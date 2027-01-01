import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailSends } from "@/lib/db/schema";
import { recordEmailEvent } from "@/lib/email/events";
import { isUuid } from "@/lib/ids";

type Payload = { type?: unknown; created_at?: unknown; data?: Record<string, unknown> };

const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const record = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/**
 * Applies one verified webhook from Resend. Returns what was done with it, for
 * the log. Opens and clicks are left out on purpose: we count our own, and
 * would count each one twice.
 */
export async function applyResendEvent(workspaceId: string, eventId: string, payload: Payload): Promise<string> {
  const data = record(payload.data);
  const type = text(payload.type);
  const send = await findSend(workspaceId, text(data.email_id), text(record(data.tags).send_id));
  if (!send) return "not ours";

  // Resend gives the Message-ID only here. It lets a reply find this email, and
  // lets the next step of a sequence join the same conversation.
  const messageId = text(data.message_id);
  if (messageId && !send.internetMessageId) {
    await db
      .update(emailSends)
      .set({ internetMessageId: messageId })
      .where(and(eq(emailSends.id, send.id), isNull(emailSends.internetMessageId)));
  }

  const created = new Date(text(payload.created_at) ?? "");
  const event = {
    externalId: `resend:${eventId}`,
    occurredAt: Number.isNaN(created.getTime()) ? new Date() : created,
  };
  switch (type) {
    case "email.delivered":
      await recordEmailEvent(send, { ...event, type: "delivered" });
      return "delivered";
    case "email.bounced": {
      const bounce = record(data.bounce);
      const isTemporary = bounce.type !== undefined && bounce.type !== "Permanent";
      await recordEmailEvent(send, {
        ...event,
        type: "bounced",
        isTemporary,
        detail: text(bounce.message) ?? "The address did not accept the email",
      });
      return isTemporary ? "bounced for now" : "bounced";
    }
    case "email.suppressed":
      await recordEmailEvent(send, {
        ...event,
        type: "bounced",
        detail: "Resend will not send to this address: it bounced or complained before",
      });
      return "bounced";
    case "email.complained":
      await recordEmailEvent(send, { ...event, type: "complained", detail: "Marked an email as spam" });
      return "complained";
    case "email.failed": {
      const reason = text(record(data.failed).reason) ?? "no reason given";
      await db
        .update(emailSends)
        .set({ status: "failed", failureReason: `Resend could not send it: ${reason.replaceAll("_", " ")}` })
        .where(and(eq(emailSends.id, send.id), inArray(emailSends.status, ["queued", "sent"])));
      return "failed";
    }
    default:
      return "nothing to do";
  }
}

async function findSend(workspaceId: string, emailId: string | null, sendId: string | null) {
  const find = async (match: ReturnType<typeof eq>) =>
    (await db.select().from(emailSends).where(and(eq(emailSends.workspaceId, workspaceId), match)).limit(1))[0];
  return (
    (emailId ? await find(eq(emailSends.resendMessageId, emailId)) : undefined) ??
    (isUuid(sendId) ? await find(eq(emailSends.id, sendId)) : undefined)
  );
}
