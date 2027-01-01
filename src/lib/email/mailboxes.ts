import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { activities, emailMessages, emailThreads, mailboxes, suggestedContacts } from "@/lib/db/schema";
import type { TokenSet } from "@/lib/microsoft/oauth";
import { packTokens } from "@/lib/microsoft/tokens";

import { cleanAddress } from "./addresses";
import { endSequencesFrom } from "./let-go";
import { removeTimelineEntries } from "./threads";

// Connecting, pausing and letting go of a person's mailbox.

type Who = { workspaceId: string; userId: string };

/**
 * Saves a mailbox its owner has just signed in to. Signing in again to one that
 * was broken or disconnected picks up where its sync left off. One mailbox per
 * person, and nobody can take over a colleague's.
 */
export async function connectMailbox(
  who: Who,
  profile: { email: string; displayName: string | null },
  tokens: TokenSet,
): Promise<{ mailboxId: string } | { error: "taken" | "other_address" }> {
  const email = cleanAddress(profile.email);
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({
        id: mailboxes.id,
        userId: mailboxes.userId,
        email: mailboxes.email,
        status: mailboxes.status,
        privateAddresses: mailboxes.privateAddresses,
      })
      .from(mailboxes)
      .where(
        and(
          eq(mailboxes.workspaceId, who.workspaceId),
          sql`(${mailboxes.email} = ${email} or ${mailboxes.userId} = ${who.userId})`,
        ),
      )
      .for("update");
    const same = existing.find((b) => b.email === email);
    if (same && same.userId !== who.userId && same.status !== "disconnected") return { error: "taken" };
    if (existing.some((b) => b.userId === who.userId && b.email !== email && b.status !== "disconnected")) {
      return { error: "other_address" };
    }
    const values = {
      userId: who.userId,
      displayName: profile.displayName,
      tokensEnc: packTokens(tokens),
      tokenExpiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
      // Theirs from a mailbox they had before, and never the list of whoever had this one.
      privateAddresses: [...new Set(existing.filter((b) => b.userId === who.userId).flatMap((b) => b.privateAddresses))],
      status: "active" as const,
      lastError: null,
      updatedAt: new Date(),
    };
    const [box] = await tx
      .insert(mailboxes)
      .values({ workspaceId: who.workspaceId, email, ...values })
      .onConflictDoUpdate({ target: [mailboxes.workspaceId, mailboxes.email], set: values })
      .returning({ id: mailboxes.id });
    // Whom its last owner wrote to is not for the next one.
    if (same && same.userId !== who.userId) await tx.delete(suggestedContacts).where(eq(suggestedContacts.mailboxId, box.id));
    await audit(
      {
        workspaceId: who.workspaceId,
        actorId: who.userId,
        via: "web",
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: box.id,
        summary: `Connected the mailbox ${email}`,
      },
      tx,
    );
    return { mailboxId: box.id };
  });
}

/**
 * Lets go of a mailbox. Its tokens are destroyed either way. With `deleteMail`
 * the conversations it brought in go too, and the timeline entries made from
 * them, unless a colleague's mailbox has the same message. The row stays, for
 * what its owner keeps private: connecting again must not bring that in.
 */
export async function disconnectMailbox(who: Who, mailboxId: string, deleteMail: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [box] = await tx
      .update(mailboxes)
      .set({ status: "disconnected", tokensEnc: "", lastError: null, updatedAt: new Date() })
      .where(
        and(
          eq(mailboxes.id, mailboxId),
          eq(mailboxes.workspaceId, who.workspaceId),
          ne(mailboxes.status, "disconnected"),
        ),
      )
      .returning({ email: mailboxes.email, userId: mailboxes.userId });
    if (!box) return false;
    if (deleteMail) {
      // It will not come back as it was: the conversations that its next steps belong to are gone.
      await endSequencesFrom(tx, { workspaceId: who.workspaceId, mailboxIds: [mailboxId] }, `The mailbox ${box.email} was disconnected`);
      const gone = await tx.delete(emailMessages).where(eq(emailMessages.mailboxId, mailboxId)).returning({
        workspaceId: emailMessages.workspaceId,
        internetMessageId: emailMessages.internetMessageId,
        providerMessageId: emailMessages.providerMessageId,
      });
      await removeTimelineEntries(tx, gone);
      await tx
        .delete(activities)
        .where(
          and(
            eq(activities.workspaceId, who.workspaceId),
            eq(activities.source, "calendar_sync"),
            eq(activities.createdBy, box.userId),
          ),
        );
      await tx.delete(emailThreads).where(eq(emailThreads.mailboxId, mailboxId));
      await tx.delete(suggestedContacts).where(eq(suggestedContacts.mailboxId, mailboxId));
      await tx.update(mailboxes).set({ syncState: {}, signatureHtml: null, lastSyncedAt: null }).where(eq(mailboxes.id, mailboxId));
    }
    await audit(
      {
        workspaceId: who.workspaceId,
        actorId: who.userId,
        via: "web",
        action: "mailbox.disconnected",
        entityType: "mailbox",
        entityId: mailboxId,
        summary: `Disconnected the mailbox ${box.email}${deleteMail ? " and deleted its mail from the CRM" : ""}`,
      },
      tx,
    );
    return true;
  });
}

/** Changes the owner's own settings for their mailbox. */
export async function updateMyMailbox(
  who: Who,
  changes: Partial<Pick<typeof mailboxes.$inferInsert, "syncCalendar" | "signatureHtml">>,
): Promise<boolean> {
  const rows = await db
    .update(mailboxes)
    .set({
      ...changes,
      // Turning the calendar off also forgets the meetings that were coming up.
      ...(changes.syncCalendar === false
        ? { syncState: sql`${mailboxes.syncState} || '{"upcoming": [], "calendarLoggedTo": null}'::jsonb` }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(mailboxes.workspaceId, who.workspaceId),
        eq(mailboxes.userId, who.userId),
        ne(mailboxes.status, "disconnected"),
      ),
    )
    .returning({ id: mailboxes.id });
  return rows.length > 0;
}

/** Pauses the sync, or starts it again. Does nothing to a mailbox that is broken. */
export async function setPaused(who: Who, paused: boolean): Promise<boolean> {
  const rows = await db
    .update(mailboxes)
    .set({ status: paused ? "paused" : "active", updatedAt: new Date() })
    .where(
      and(
        eq(mailboxes.workspaceId, who.workspaceId),
        eq(mailboxes.userId, who.userId),
        eq(mailboxes.status, paused ? "active" : "paused"),
      ),
    )
    .returning({ id: mailboxes.id });
  return rows.length > 0;
}

export type MailboxSummary = Pick<
  typeof mailboxes.$inferSelect,
  "id" | "userId" | "email" | "status" | "lastSyncedAt" | "lastError"
>;

/** Every connected mailbox, for the settings page. Without anything secret. */
export async function listMailboxes(workspaceId: string): Promise<MailboxSummary[]> {
  return db
    .select({
      id: mailboxes.id,
      userId: mailboxes.userId,
      email: mailboxes.email,
      status: mailboxes.status,
      lastSyncedAt: mailboxes.lastSyncedAt,
      lastError: mailboxes.lastError,
    })
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, workspaceId), inArray(mailboxes.status, ["active", "paused", "needs_reconnect"])))
    .orderBy(asc(mailboxes.createdAt));
}

/** A short text that changes whenever a sync in the workspace brings something in or finishes. */
export async function syncStamp(workspaceId: string): Promise<string> {
  const [row] = await db.execute<{ stamp: string }>(sql`
    select concat_ws('/',
      (select max(last_synced_at) from mailboxes where workspace_id = ${workspaceId}),
      (select count(*) from email_messages where workspace_id = ${workspaceId}),
      (select count(*) from suggested_contacts where workspace_id = ${workspaceId}),
      (select count(*) from mailboxes where workspace_id = ${workspaceId} and status = 'needs_reconnect')) as stamp`);
  return row?.stamp ?? "";
}
