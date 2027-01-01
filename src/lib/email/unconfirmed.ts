import "server-only";
import { and, desc, eq, gt, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailMessages, emailSends, sequenceEnrollments, type mailboxes } from "@/lib/db/schema";
import type { GraphClient } from "@/lib/microsoft/graph";
import type { GraphMessage } from "@/lib/microsoft/message";

import { logSent } from "./outbound";
import { isPrivate } from "./private";
import { privateList } from "./private-list";

// Emails nobody could vouch for when they were sent (outcome.ts), and what
// happens once something shows that they went.

type Send = typeof emailSends.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** SQL for isUnconfirmed(). */
export const unconfirmed = and(eq(emailSends.status, "sent"), isNotNull(emailSends.failureReason));

/** Why a sequence stopped for somebody, when nobody knows whether their last email went. */
export const UNSURE = "unsure";

/**
 * It went after all. Does what was held back until we knew: the timeline, and
 * the rest of a sequence. Safe to call for any email, as often as you like.
 */
export async function confirmSent(tx: Tx, sendId: string): Promise<Send | null> {
  const [send] = await tx
    .update(emailSends)
    .set({
      failureReason: null,
      threadId: sql`coalesce(${emailSends.threadId}, (select m.thread_id from ${emailMessages} m
        where m.mailbox_id = ${emailSends.mailboxId} and m.internet_message_id = ${emailSends.internetMessageId} limit 1))`,
    })
    .where(and(eq(emailSends.id, sendId), unconfirmed))
    .returning();
  if (!send) return null;
  if (send.contactId) await logSent(tx, send, send.sentAt ?? new Date());
  if (send.enrollmentId) await carryOn(tx, send.enrollmentId);
  return send;
}

/** Puts somebody back in their sequence. The job sees that the step has gone, and moves on to the next. */
async function carryOn(tx: Tx, enrollmentId: string) {
  await tx
    .update(sequenceEnrollments)
    .set({ status: "active", stoppedReason: null, finishedAt: null, nextRunAt: new Date() })
    .where(
      and(
        eq(sequenceEnrollments.id, enrollmentId),
        eq(sequenceEnrollments.status, "stopped"),
        eq(sequenceEnrollments.stoppedReason, UNSURE),
        // They may have been added again meanwhile, and nobody is in a sequence twice.
        sql`not exists (select 1 from sequence_enrollments other where other.status = 'active'
          and other.sequence_id = ${sequenceEnrollments.sequenceId} and other.contact_id = ${sequenceEnrollments.contactId})`,
      ),
    );
}

const LOOK_BACK_DAYS = 3;
const AT_MOST = 20;

/** Looks in the mailbox for the emails it never confirmed. One that is no longer a draft has gone. */
export async function settleUnconfirmed(mailbox: Pick<typeof mailboxes.$inferSelect, "id">, graph: GraphClient): Promise<void> {
  const waiting = await db
    .select({ id: emailSends.id, messageId: emailSends.internetMessageId, toEmail: emailSends.toEmail })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.mailboxId, mailbox.id),
        unconfirmed,
        isNotNull(emailSends.internetMessageId),
        gt(emailSends.sentAt, sql`now() - make_interval(days => ${LOOK_BACK_DAYS})`),
      ),
    )
    .orderBy(desc(emailSends.sentAt))
    .limit(AT_MOST);
  const kept = waiting.length > 0 ? await privateList(mailbox.id) : [];
  const went: string[] = [];
  for (const { id, messageId, toEmail } of waiting) {
    if (isPrivate(kept, toEmail)) continue;
    const found = await graph.get<{ value: GraphMessage[] }>("/me/messages", {
      query: { $filter: `internetMessageId eq '${(messageId as string).replaceAll("'", "''")}'`, $select: "id,isDraft" },
    });
    if (found.value.some((m) => m.isDraft === false)) went.push(id);
  }
  for (const id of went) await db.transaction((tx) => confirmSent(tx, id));
}
