import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import {
  contacts,
  emailEvents,
  emailSends,
  sequenceEnrollments,
  type NotificationKind,
} from "@/lib/db/schema";
import { notify } from "@/lib/notifications/notify";

import { suppress } from "./suppressions";

type EventType = (typeof emailEvents.$inferInsert)["type"];
type Send = typeof emailSends.$inferSelect;
type Status = Send["status"];

/**
 * How far along an email is. Status only ever moves up this list. "failed" is
 * at the bottom because an event is proof that the email did go after all.
 */
const RANK: Record<Status, number> = {
  failed: 0, queued: 0, sent: 1, delivered: 2, opened: 3, clicked: 4, bounced: 5, unsubscribed: 5,
};
const STATUS: Partial<Record<EventType, Status>> = {
  delivered: "delivered", open: "opened", click: "clicked", bounced: "bounced", unsubscribed: "unsubscribed",
  // Marking an email as spam is an opt-out, only ruder.
  complained: "unsubscribed",
};

/** The next status, worked out on the row as it is now: two events can arrive at once. */
function statusAfter(next: Status) {
  const below = (Object.keys(RANK) as Status[]).filter((s) => RANK[s] < RANK[next]);
  return sql`case when ${inArray(emailSends.status, below)} then ${next}::email_send_status else ${emailSends.status} end`;
}

const TELLS_SENDER: Partial<Record<EventType, { kind: NotificationKind; verb: string }>> = {
  open: { kind: "email_opened", verb: "opened your email" },
  click: { kind: "email_clicked", verb: "clicked a link in your email" },
  replied: { kind: "email_replied", verb: "replied" },
  bounced: { kind: "email_bounced", verb: "did not get your email: it bounced" },
};

/**
 * Records one thing that happened to an email we sent, and everything that
 * follows from it: the totals on the send, opt-outs, stopping a sequence, and
 * telling the sender. Every source (pixel, links, webhooks, mailbox sync) goes
 * through here. Returns false if this exact event was already recorded.
 */
export async function recordEmailEvent(
  send: Send,
  event: {
    type: EventType;
    url?: string | null;
    userAgent?: string | null;
    isMachine?: boolean;
    /** The source's own id, so a repeated webhook counts once. */
    externalId?: string | null;
    occurredAt?: Date;
    detail?: string | null;
    /** For a bounce that may not happen next time, such as a full mailbox. The address is not opted out. */
    isTemporary?: boolean;
  },
): Promise<boolean> {
  const at = event.occurredAt ?? new Date();
  const isMachine = event.isMachine ?? false;
  const firstAt = (column: PgColumn) => sql`coalesce(${column}, ${at.toISOString()}::timestamptz)`;

  // All or nothing. If the event were saved and the opt-out lost, a repeat of
  // the webhook would be ignored and the person would go on getting email.
  const isNew = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(emailEvents)
      .values({
        workspaceId: send.workspaceId,
        sendId: send.id,
        type: event.type,
        url: event.url?.slice(0, 2000) ?? null,
        userAgent: event.userAgent?.slice(0, 400) ?? null,
        isMachine,
        externalId: event.externalId ?? null,
        occurredAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: emailEvents.id });
    if (inserted.length === 0) return false;
    if (isMachine) return true;

    const next = STATUS[event.type];
    await tx
      .update(emailSends)
      .set({
        // Whatever happened to it, it was sent, even if we crashed before saying so.
        sentAt: firstAt(emailSends.sentAt),
        ...(next ? { status: statusAfter(next) } : {}),
        ...(event.type === "delivered"
          ? {
              deliveredAt: at,
              failureReason: sql`case when ${emailSends.status} = 'failed' then null else ${emailSends.failureReason} end`,
            }
          : {}),
        ...(event.type === "open"
          ? { openCount: sql`${emailSends.openCount} + 1`, openedAt: firstAt(emailSends.openedAt), lastOpenedAt: at }
          : {}),
        ...(event.type === "click"
          ? {
              clickCount: sql`${emailSends.clickCount} + 1`,
              clickedAt: firstAt(emailSends.clickedAt),
              lastClickedAt: at,
              // A click is also proof of an open, even if images were blocked.
              openedAt: firstAt(emailSends.openedAt),
            }
          : {}),
        ...(event.type === "bounced" ? { bouncedAt: at, failureReason: event.detail?.slice(0, 500) ?? null } : {}),
        ...(event.type === "unsubscribed" || event.type === "complained"
          ? { unsubscribedAt: firstAt(emailSends.unsubscribedAt) }
          : {}),
        ...(event.type === "replied" ? { repliedAt: firstAt(emailSends.repliedAt) } : {}),
      })
      .where(eq(emailSends.id, send.id));

    if (event.isTemporary) return true;
    if (event.type === "bounced" || event.type === "complained" || event.type === "unsubscribed") {
      await suppress(
        {
          workspaceId: send.workspaceId,
          email: send.toEmail,
          reason: event.type,
          detail: event.detail ?? `After "${send.subject}"`,
        },
        tx,
      );
    }
    if (send.contactId && ["replied", "bounced", "complained", "unsubscribed"].includes(event.type)) {
      await stopSequences(send.workspaceId, send.contactId, event.type as StopReason, tx);
    }
    return true;
  });
  if (!isNew) return false;
  if (isMachine) return true;

  const first =
    (event.type === "open" && !send.openedAt) ||
    (event.type === "click" && !send.clickedAt) ||
    (event.type === "replied" && !send.repliedAt) ||
    (event.type === "bounced" && !send.bouncedAt);
  const tells = TELLS_SENDER[event.type];
  // A campaign would ring the bell hundreds of times. Its page has the figures.
  if (first && tells && send.sentBy && send.kind !== "campaign") {
    const who = await recipientName(send);
    await notify({
      workspaceId: send.workspaceId,
      userIds: [send.sentBy],
      kind: tells.kind,
      title: `${who} ${tells.verb}`,
      body: send.subject,
      href: send.threadId ? `/inbox/${send.threadId}` : send.contactId ? `/contacts/${send.contactId}` : null,
      dedupeKey: `email-${event.type}:${send.id}`,
    });
  }
  return true;
}

type StopReason = "replied" | "bounced" | "complained" | "unsubscribed" | "stopped";

/** Ends every sequence a contact is in. A reply is a success; the rest are not. */
export async function stopSequences(
  workspaceId: string,
  contactId: string,
  reason: StopReason,
  tx: Pick<typeof db, "update"> = db,
) {
  await tx
    .update(sequenceEnrollments)
    .set({
      status: reason === "replied" ? "replied" : "stopped",
      stoppedReason: reason,
      nextRunAt: null,
      finishedAt: new Date(),
    })
    .where(
      and(
        eq(sequenceEnrollments.workspaceId, workspaceId),
        eq(sequenceEnrollments.contactId, contactId),
        eq(sequenceEnrollments.status, "active"),
        isNull(sequenceEnrollments.finishedAt),
      ),
    );
}

async function recipientName(send: Send): Promise<string> {
  if (!send.contactId) return send.toEmail;
  const [c] = await db
    .select({ first: contacts.firstName, last: contacts.lastName })
    .from(contacts)
    .where(eq(contacts.id, send.contactId))
    .limit(1);
  return [c?.first, c?.last].filter(Boolean).join(" ") || send.toEmail;
}

/** The send a public link belongs to, or null. Tokens are random, so this is the only check needed. */
export async function findSendByToken(token: string): Promise<Send | null> {
  if (!/^[\w-]{16,64}$/.test(token)) return null;
  const [send] = await db.select().from(emailSends).where(eq(emailSends.trackingToken, token)).limit(1);
  return send ?? null;
}
