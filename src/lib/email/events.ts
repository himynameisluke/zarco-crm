import "server-only";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import {
  contacts,
  emailEvents,
  emailMessages,
  emailSends,
  sequenceEnrollments,
  type NotificationKind,
} from "@/lib/db/schema";
import { notify } from "@/lib/notifications/notify";

import { OPEN_IS_AN_ESTIMATE } from "./outcome";
import { suppress } from "./suppressions";
import { confirmSent, unconfirmed, UNSURE } from "./unconfirmed";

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

const TELLS_SENDER: Partial<Record<EventType, NotificationKind>> = {
  open: "email_opened",
  click: "email_clicked",
  replied: "email_replied",
  bounced: "email_bounced",
};

/** What the sender is told. Opens and clicks do not say who: everybody on an email gets the same copy of it. */
export function tellingWords(type: EventType, who: string, hasOthers: boolean): { title: string; note?: string } {
  const whom = hasOthers ? `${who} and others` : who;
  switch (type) {
    case "open":
      return {
        title: `Your email to ${whom} was opened`,
        note: OPEN_IS_AN_ESTIMATE,
      };
    case "click":
      return { title: hasOthers ? `Somebody clicked a link in your email to ${whom}` : `${who} clicked a link in your email` };
    case "bounced":
      return { title: `${who} did not get your email: it bounced` };
    default:
      return { title: `${who} replied` };
  }
}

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
  const outcome = await db.transaction(async (tx): Promise<"repeat" | "noted" | "counted"> => {
    const endMarketing = async (reason: "bounced" | "complained" | "unsubscribed") => {
      await suppress(
        {
          workspaceId: send.workspaceId,
          email: send.toEmail,
          reason,
          detail: event.detail ?? `After "${send.subject}"`,
        },
        tx,
      );
      if (send.contactId) await stopSequences(send.workspaceId, send.contactId, reason, tx);
    };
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
    if (inserted.length === 0) {
      // Their "unsubscribe" counts each time: somebody may have let them back in since the first.
      if (event.type === "unsubscribed") await endMarketing("unsubscribed");
      return "repeat";
    }
    if (send.mailboxId && (event.type === "open" || event.type === "click")) {
      // One that Microsoft never confirmed may still be a draft, and to look at it there opens it too.
      const [inDoubt] = await tx.select({ id: emailSends.id }).from(emailSends).where(and(eq(emailSends.id, send.id), unconfirmed));
      if (inDoubt) return "noted";
    } else {
      await confirmSent(tx, send.id);
    }
    if (isMachine) return "noted";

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

    if (event.isTemporary) return "counted";
    if (event.type === "bounced" || event.type === "complained" || event.type === "unsubscribed") {
      await endMarketing(event.type);
    }
    if (event.type === "replied" && send.contactId) await stopSequences(send.workspaceId, send.contactId, "replied", tx);
    return "counted";
  });
  if (outcome !== "counted") return outcome === "noted";

  const first =
    (event.type === "open" && !send.openedAt) ||
    (event.type === "click" && !send.clickedAt) ||
    (event.type === "replied" && !send.repliedAt) ||
    (event.type === "bounced" && !send.bouncedAt);
  const kind = TELLS_SENDER[event.type];
  // A campaign would ring the bell hundreds of times. Its page has the figures.
  if (first && kind && send.sentBy && send.kind !== "campaign") {
    const { title, note } = tellingWords(event.type, await recipientName(send), await wentToOthers(send));
    await notify({
      workspaceId: send.workspaceId,
      userIds: [send.sentBy],
      kind,
      title,
      body: [send.subject, note].filter(Boolean).join(" · "),
      href: send.threadId ? `/inbox/${send.threadId}` : send.contactId ? `/contacts/${send.contactId}` : null,
      dedupeKey: `email-${event.type}:${send.id}`,
    });
  }
  return true;
}

type StopReason = "replied" | "bounced" | "complained" | "unsubscribed" | "stopped";

/**
 * Ends every sequence a contact is in, also one that is waiting for somebody to
 * look in Sent Items. A reply is a success; the rest are not.
 */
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
        or(eq(sequenceEnrollments.status, "active"), eq(sequenceEnrollments.stoppedReason, UNSURE)),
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

/** Whether more people than the one it was for were on it. */
async function wentToOthers(send: Send): Promise<boolean> {
  if (!send.internetMessageId) return false;
  const [message] = await db
    .select({ to: emailMessages.toRecipients, cc: emailMessages.ccRecipients })
    .from(emailMessages)
    .where(and(eq(emailMessages.workspaceId, send.workspaceId), eq(emailMessages.internetMessageId, send.internetMessageId)))
    .limit(1);
  return message ? message.to.length + message.cc.length > 1 : false;
}

/** The send a public link belongs to, or null. Tokens are random, so this is the only check needed. */
export async function findSendByToken(token: string): Promise<Send | null> {
  if (!/^[\w-]{16,64}$/.test(token)) return null;
  const [send] = await db.select().from(emailSends).where(eq(emailSends.trackingToken, token)).limit(1);
  return send ?? null;
}
