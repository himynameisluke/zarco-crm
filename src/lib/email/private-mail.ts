import "server-only";
import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  activities,
  auditLog,
  contacts,
  emailMessages,
  emailSends,
  emailThreads,
  mailboxes,
  organizations,
  sequenceEnrollments,
  suggestedContacts,
} from "@/lib/db/schema";

import { isPrivate, MOST_PRIVATE } from "./private";
import { readSyncState, type StoredMeeting } from "./sync-state";
import { refreshThread, removeTimelineEntries } from "./threads";
import { UNSURE } from "./unconfirmed";

// Keeping somebody out of the CRM, for the owner of a mailbox. Every way mail
// gets in reads the list first (private-list.ts). Putting an address on the list takes out
// what that person's own mailbox had brought in. What a colleague's mailbox
// holds is that colleague's to decide.

type Who = { workspaceId: string; userId: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

const mine = (who: Who) => and(eq(mailboxes.workspaceId, who.workspaceId), eq(mailboxes.userId, who.userId));

/** SQL for the same rule as isPrivate(), for one entry. */
function covers(entry: string, address: PgColumn | SQL): SQL {
  return entry.includes("@")
    ? sql`lower(${address}) = ${entry}`
    : sql`('.' || split_part(lower(${address}), '@', 2)) like ${`%.${entry}`}`;
}

const anyOf = (entry: string, people: PgColumn | SQL) =>
  sql`exists (select 1 from jsonb_array_elements(${people}) p where ${covers(entry, sql`p ->> 'email'`)})`;

/** Everything a person's own mailboxes have put in the CRM that involves an address or a domain. */
async function findPrivate(reader: Reader, who: Who, entry: string) {
  const boxes = await reader.select({ id: mailboxes.id, syncState: mailboxes.syncState }).from(mailboxes).where(mine(who));
  const ids = boxes.map((b) => b.id);
  if (ids.length === 0) return { boxes, messages: [], sends: [], meetings: [], suggestions: [] };
  const messages = await reader
    .select({ id: emailMessages.id, messageId: emailMessages.internetMessageId })
    .from(emailMessages)
    .where(
      and(
        inArray(emailMessages.mailboxId, ids),
        or(
          covers(entry, emailMessages.fromEmail),
          anyOf(entry, emailMessages.toRecipients),
          anyOf(entry, emailMessages.ccRecipients),
        ),
      ),
    );
  const messageIds = messages.flatMap((m) => m.messageId ?? []);
  const sends = await reader
    .select({ id: emailSends.id, messageId: emailSends.internetMessageId })
    .from(emailSends)
    .where(
      and(
        inArray(emailSends.mailboxId, ids),
        // A campaign is the team's, and its figures count everybody it went to.
        ne(emailSends.kind, "campaign"),
        or(covers(entry, emailSends.toEmail), messageIds.length > 0 ? inArray(emailSends.internetMessageId, messageIds) : undefined),
      ),
    );
  const meetings = await reader
    .select({ id: activities.id })
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, who.workspaceId),
        eq(activities.source, "calendar_sync"),
        eq(activities.createdBy, who.userId),
        anyOf(entry, sql`coalesce(${activities.metadata} -> 'attendees', '[]'::jsonb)`),
      ),
    );
  const suggestions = await reader
    .select({ id: suggestedContacts.id })
    .from(suggestedContacts)
    .where(and(inArray(suggestedContacts.mailboxId, ids), covers(entry, suggestedContacts.email)));
  return { boxes, messages, sends, meetings, suggestions };
}

type Found = Awaited<ReturnType<typeof findPrivate>>;
type Box = Found["boxes"][number];

/** A mailbox's coming meetings: those to lose, and those to keep. */
function splitUpcoming(box: Box, entry: string) {
  const { upcoming } = readSyncState(box.syncState);
  const withThem = (m: StoredMeeting) => m.attendees.some((a) => isPrivate([entry], a.email));
  return { lost: upcoming.filter(withThem), kept: upcoming.filter((m) => !withThem(m)) };
}

export type PrivateCount = { emails: number; meetings: number; suggestions: number };

function countOf(found: Found, entry: string): PrivateCount {
  const stored = new Set(found.messages.flatMap((m) => m.messageId ?? []));
  return {
    // An email the CRM sent is usually in both places.
    emails: found.messages.length + found.sends.filter((s) => !s.messageId || !stored.has(s.messageId)).length,
    meetings: found.meetings.length + found.boxes.reduce((n, b) => n + splitUpcoming(b, entry).lost.length, 0),
    suggestions: found.suggestions.length,
  };
}

/** How much would leave the CRM if this was kept private. */
export async function countPrivate(who: Who, entry: string): Promise<PrivateCount> {
  return countOf(await findPrivate(db, who, entry), entry);
}

/**
 * Puts an address or a domain on the list and takes out what is stored from
 * this person's mailboxes. Returns what went, or null if the list is full or
 * they have no mailbox.
 */
export async function keepPrivate(who: Who, entry: string): Promise<PrivateCount | null> {
  return db.transaction(async (tx) => {
    // Whoever is saving mail holds these rows until they are done, and then it is found below.
    const locked = await tx.select({ list: mailboxes.privateAddresses }).from(mailboxes).where(mine(who)).for("update");
    if (locked.length === 0 || locked.some((b) => b.list.length >= MOST_PRIVATE && !b.list.includes(entry))) return null;
    await tx
      .update(mailboxes)
      .set({ privateAddresses: sql`array_append(array_remove(${mailboxes.privateAddresses}, ${entry}), ${entry})`, updatedAt: new Date() })
      .where(mine(who));

    const found = await findPrivate(tx, who, entry);
    const people = await peopleOn(tx, who, entry, found);
    await removeMail(tx, who, found);
    await unfileThreads(tx, who, found, entry);
    if (found.meetings.length > 0) await tx.delete(activities).where(inArray(activities.id, found.meetings.map((m) => m.id)));
    if (found.suggestions.length > 0) {
      await tx.delete(suggestedContacts).where(inArray(suggestedContacts.id, found.suggestions.map((s) => s.id)));
    }
    for (const box of found.boxes) {
      const { lost, kept } = splitUpcoming(box, entry);
      if (lost.length === 0) continue;
      await tx
        .update(mailboxes)
        .set({ syncState: sql`${mailboxes.syncState} || ${JSON.stringify({ upcoming: kept })}::jsonb` })
        .where(eq(mailboxes.id, box.id));
    }
    await stopSequencesTo(tx, who, found, entry);
    await redateContacts(tx, who.workspaceId, people);

    const count = countOf(found, entry);
    await audit(
      {
        workspaceId: who.workspaceId,
        actorId: who.userId,
        via: "web",
        action: "mailbox.private_added",
        entityType: "mailbox",
        // The list is for its owner only, so the address is not named.
        summary: `Chose an address to keep private. It took ${count.emails} ${count.emails === 1 ? "email" : "emails"} and ${count.meetings} ${count.meetings === 1 ? "meeting" : "meetings"} out of the CRM`,
      },
      tx,
    );
    return count;
  });
}

/** Takes an entry off the list. Email from now on comes in again. */
export async function stopKeepingPrivate(who: Who, entry: string): Promise<void> {
  await db
    .update(mailboxes)
    .set({ privateAddresses: sql`array_remove(${mailboxes.privateAddresses}, ${entry})`, updatedAt: new Date() })
    .where(mine(who));
}

/** The contacts on what is about to go, whose "last contacted" may have come from it. */
async function peopleOn(tx: Tx, who: Who, entry: string, { messages }: Found): Promise<string[]> {
  const ids = messages.map((m) => m.id);
  const onThem =
    ids.length === 0
      ? undefined
      : sql`lower(${contacts.email}) in (
          select m.from_email from email_messages m where ${inArray(sql`m.id`, ids)}
          union select lower(p ->> 'email') from email_messages m, jsonb_array_elements(m.to_recipients || m.cc_recipients) p
            where ${inArray(sql`m.id`, ids)})`;
  const rows = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, who.workspaceId), or(covers(entry, contacts.email), onThem)));
  return rows.map((r) => r.id);
}

async function removeMail(tx: Tx, who: Who, found: Found) {
  if (found.messages.length > 0) {
    const gone = await tx
      .delete(emailMessages)
      .where(inArray(emailMessages.id, found.messages.map((m) => m.id)))
      .returning();
    await removeTimelineEntries(tx, gone);
    for (const threadId of new Set(gone.map((m) => m.threadId))) await refreshThread(tx, threadId);
  }
  if (found.sends.length === 0) return;
  const ids = found.sends.map((s) => s.id);
  // What was tracked about them goes with them.
  await tx.delete(emailSends).where(inArray(emailSends.id, ids));
  await tx
    .delete(activities)
    .where(and(eq(activities.workspaceId, who.workspaceId), inArray(activities.externalId, ids.map((id) => `send:${id}`))));
  // The history still says that somebody sent something, but not to whom or about what.
  await tx
    .update(auditLog)
    .set({ summary: "Sent an email that they have since made private", before: null })
    .where(and(eq(auditLog.workspaceId, who.workspaceId), eq(auditLog.action, "email.sent"), inArray(auditLog.entityId, ids)));
}

/** A conversation that goes on without them is not about them any more. */
async function unfileThreads(tx: Tx, who: Who, { boxes }: Found, entry: string) {
  await tx
    .update(emailThreads)
    .set({ contactId: null })
    .where(
      and(
        inArray(emailThreads.mailboxId, boxes.map((b) => b.id)),
        sql`exists (select 1 from ${contacts} where ${contacts.id} = ${emailThreads.contactId}
          and ${contacts.workspaceId} = ${who.workspaceId} and ${covers(entry, contacts.email)})`,
      ),
    );
}

async function stopSequencesTo(tx: Tx, who: Who, { boxes }: Found, entry: string) {
  await tx
    .update(sequenceEnrollments)
    .set({ status: "stopped", stoppedReason: "stopped", nextRunAt: null, finishedAt: new Date() })
    .where(
      and(
        eq(sequenceEnrollments.workspaceId, who.workspaceId),
        inArray(sequenceEnrollments.mailboxId, boxes.map((b) => b.id)),
        or(eq(sequenceEnrollments.status, "active"), eq(sequenceEnrollments.stoppedReason, UNSURE)),
        sql`exists (select 1 from ${contacts} where ${contacts.id} = ${sequenceEnrollments.contactId} and ${covers(entry, contacts.email)})`,
      ),
    );
}

/** Works out again when these contacts, and their companies, were last in touch, from what is left. */
async function redateContacts(tx: Tx, workspaceId: string, ids: string[]) {
  if (ids.length === 0) return;
  const inTouch = sql`type in ('call', 'meeting', 'email') and occurred_at <= now()`;
  await tx
    .update(contacts)
    .set({
      lastContactedAt: sql`greatest(
        (select max(occurred_at) from activities a where a.workspace_id = ${workspaceId}
          and a.subject_type = 'contact' and a.subject_id = ${contacts.id} and ${inTouch}),
        (select max(m.sent_at) from email_messages m where m.workspace_id = ${workspaceId}
          and (m.from_email = lower(${contacts.email}) or (m.to_recipients || m.cc_recipients) @> jsonb_build_array(jsonb_build_object('email', lower(${contacts.email}))))))`,
      lastReplyAt: sql`(select max(m.sent_at) from email_messages m where m.workspace_id = ${workspaceId}
        and m.direction = 'in' and m.from_email = lower(${contacts.email}))`,
    })
    .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, ids)));
  await tx
    .update(organizations)
    .set({
      lastContactedAt: sql`greatest(
        (select max(c.last_contacted_at) from contacts c where c.workspace_id = ${workspaceId} and c.organization_id = ${organizations.id}),
        (select max(occurred_at) from activities a where a.workspace_id = ${workspaceId} and ${inTouch}
          and ((a.subject_type = 'organization' and a.subject_id = ${organizations.id})
            or (a.subject_type = 'deal' and a.subject_id in (select d.id from deals d where d.organization_id = ${organizations.id})))))`,
    })
    .where(
      and(
        eq(organizations.workspaceId, workspaceId),
        sql`${organizations.id} in (select c.organization_id from contacts c where ${inArray(sql`c.id`, ids)})`,
      ),
    );
}
