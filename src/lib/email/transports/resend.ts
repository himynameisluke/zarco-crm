import "server-only";

import type { EmailTransport, OutgoingEmail, SendResult } from "@/lib/email/transport";
import { formatAddress, readSendReply, resendRequest } from "@/lib/marketing/resend-api";
import { getResendSender } from "@/lib/marketing/resend-settings";

/** Sends bulk email through Resend. Null if the workspace has not connected it. */
export async function getResendTransport(workspaceId: string): Promise<EmailTransport | null> {
  const sender = await getResendSender(workspaceId);
  if (!sender) return null;
  return resendTransport(sender.apiKey, { email: sender.fromEmail, name: sender.fromName });
}

export function resendTransport(apiKey: string, defaultFrom: EmailTransport["defaultFrom"]): EmailTransport {
  return {
    name: "resend",
    defaultFrom,
    // Resend remembers an Idempotency-Key for 24 hours.
    idempotent: true,
    async send(email, { idempotencyKey }) {
      const attempt = async (): Promise<SendResult> =>
        readSendReply(
          await resendRequest(apiKey, "POST", "/emails", {
            body: payload(email, idempotencyKey),
            headers: { "idempotency-key": idempotencyKey },
          }),
        );
      // Most trouble lasts a moment. The key makes asking twice safe.
      const first = await attempt().catch(() => null);
      if (first && (first.ok || !first.retryable || first.blocked)) return first;
      await new Promise((resolve) => setTimeout(resolve, 800));
      return attempt();
    },
  };
}

function payload(email: OutgoingEmail, sendId: string) {
  const replyTo = email.replyToProviderMessageId;
  return {
    from: formatAddress(email.from),
    to: email.to.map(formatAddress),
    cc: email.cc?.map(formatAddress),
    bcc: email.bcc?.map(formatAddress),
    reply_to: email.replyTo ?? undefined,
    subject: email.subject,
    html: email.html,
    text: email.text,
    headers: { ...email.headers, ...(replyTo ? { "In-Reply-To": replyTo, References: replyTo } : {}) },
    // Comes back in every webhook, so an event finds its email even if we
    // crashed before saving Resend's own id.
    tags: [{ name: "send_id", value: sendId }],
  };
}
