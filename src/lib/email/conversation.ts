import "server-only";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import type { SubjectRef } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities, contacts, emailMessages, emailThreads, mailboxes } from "@/lib/db/schema";

import { refreshThread, removeTimelineEntries } from "./threads";

// Changes people make to a conversation in the inbox. Outlook is left alone.

const thisThread = (workspaceId: string, threadId: string) =>
  and(eq(emailThreads.id, threadId), eq(emailThreads.workspaceId, workspaceId));

/**
 * Archives a conversation or brings it back. An answer brings it back by itself.
 * Only for whoever's mailbox it is in: it would go from their inbox, and they
 * would not know that there was something to answer.
 */
export async function setThreadArchived(
  { workspaceId, userId }: { workspaceId: string; userId: string },
  threadId: string,
  archived: boolean,
): Promise<"done" | "gone" | "not yours"> {
  const [thread] = await db
    .select({ owner: mailboxes.userId })
    .from(emailThreads)
    .innerJoin(mailboxes, eq(mailboxes.id, emailThreads.mailboxId))
    .where(thisThread(workspaceId, threadId));
  if (!thread) return "gone";
  if (thread.owner !== userId) return "not yours";
  await db
    .update(emailThreads)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(
      and(
        thisThread(workspaceId, threadId),
        // Archiving twice must not move the date: mail that came since would be taken for old.
        archived ? isNull(emailThreads.archivedAt) : isNotNull(emailThreads.archivedAt),
      ),
    );
  return "done";
}

/** Marks everything in a conversation read, or the last email from them unread. */
export async function setThreadRead(workspaceId: string, threadId: string, read: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    const incoming = and(
      eq(emailMessages.threadId, threadId),
      eq(emailMessages.workspaceId, workspaceId),
      eq(emailMessages.direction, "in"),
    );
    if (read) {
      await tx.update(emailMessages).set({ isRead: true }).where(and(incoming, eq(emailMessages.isRead, false)));
    } else {
      const [last] = await tx
        .select({ id: emailMessages.id })
        .from(emailMessages)
        .where(incoming)
        .orderBy(desc(emailMessages.sentAt))
        .limit(1);
      if (last) await tx.update(emailMessages).set({ isRead: false }).where(eq(emailMessages.id, last.id));
    }
    const [thread] = await tx.select({ id: emailThreads.id }).from(emailThreads).where(thisThread(workspaceId, threadId));
    if (!thread) return false;
    await refreshThread(tx, threadId);
    return true;
  });
}

const COLUMN = { contact: "contactId", organization: "organizationId", deal: "dealId" } as const;

/**
 * Files a conversation under another record, and moves its timeline entries
 * with it. Choosing a contact also brings their company, if there was none.
 */
export async function setThreadLinks(
  workspaceId: string,
  threadId: string,
  kind: keyof typeof COLUMN,
  id: string | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(emailThreads).where(thisThread(workspaceId, threadId)).for("update");
    if (!before) return false;
    const links = { contactId: before.contactId, organizationId: before.organizationId, dealId: before.dealId };
    links[COLUMN[kind]] = id;
    if (kind === "contact" && id && !links.organizationId) {
      const [contact] = await tx
        .select({ organizationId: contacts.organizationId })
        .from(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)));
      links.organizationId = contact?.organizationId ?? null;
    }
    await tx.update(emailThreads).set({ ...links, updatedAt: new Date() }).where(eq(emailThreads.id, threadId));

    const subjectOf = (l: typeof links): SubjectRef | null =>
      l.contactId ? { type: "contact", id: l.contactId } : l.organizationId ? { type: "organization", id: l.organizationId } : null;
    const from = subjectOf(before);
    const to = subjectOf(links);
    if (from && to && from.id !== to.id) {
      // Only what was filed under the old record. An email we sent belongs to whoever it was sent to.
      await tx
        .update(activities)
        .set({ subjectType: to.type, subjectId: to.id })
        .where(
          and(
            eq(activities.workspaceId, workspaceId),
            eq(activities.source, "email_sync"),
            eq(activities.subjectType, from.type),
            eq(activities.subjectId, from.id),
            sql`${activities.metadata} ->> 'threadId' = ${threadId}`,
          ),
        );
    }
    return true;
  });
}

/** What a conversation is about, for a task made from it: the deal, or else the contact, or else the company. */
export async function getSubjectOfThread(
  workspaceId: string,
  threadId: string,
): Promise<{ ref: SubjectRef | null } | null> {
  const [t] = await db.select().from(emailThreads).where(thisThread(workspaceId, threadId));
  if (!t) return null;
  if (t.dealId) return { ref: { type: "deal", id: t.dealId } };
  if (t.contactId) return { ref: { type: "contact", id: t.contactId } };
  return { ref: t.organizationId ? { type: "organization", id: t.organizationId } : null };
}

/**
 * Takes a conversation out of the CRM, with its timeline entries. It stays in
 * Outlook, and whatever is said in it later stays out of the CRM as well.
 */
export async function removeThread(who: { workspaceId: string; userId: string }, threadId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [thread] = await tx.select().from(emailThreads).where(thisThread(who.workspaceId, threadId)).for("update");
    if (!thread) return false;
    const gone = await tx
      .delete(emailMessages)
      .where(and(eq(emailMessages.threadId, threadId), eq(emailMessages.workspaceId, who.workspaceId)))
      .returning({
        workspaceId: emailMessages.workspaceId,
        internetMessageId: emailMessages.internetMessageId,
        providerMessageId: emailMessages.providerMessageId,
      });
    await removeTimelineEntries(tx, gone);
    await tx.delete(emailThreads).where(eq(emailThreads.id, threadId));
    if (thread.providerThreadId) {
      const removed = sql`coalesce(${mailboxes.syncState} -> 'removed', '[]'::jsonb) || to_jsonb(${thread.providerThreadId}::text)`;
      await tx
        .update(mailboxes)
        .set({ syncState: sql`${mailboxes.syncState} || jsonb_build_object('removed', ${removed})` })
        .where(eq(mailboxes.id, thread.mailboxId));
    }
    await audit(
      {
        workspaceId: who.workspaceId,
        actorId: who.userId,
        via: "web",
        action: "email.thread_removed",
        entityType: "email_thread",
        entityId: threadId,
        summary: `Removed the conversation “${thread.subject ?? "(no subject)"}” (${gone.length} ${gone.length === 1 ? "email" : "emails"}) from the CRM`,
        before: thread,
      },
      tx,
    );
    return true;
  });
}
