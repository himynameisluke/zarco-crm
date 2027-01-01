import type { EmailAddress } from "@/lib/db/schema";

/** One finished email, ready to hand to whatever sends it. */
export type OutgoingEmail = {
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  /** Set to answer in an existing conversation: the provider's id of the message replied to. */
  replyToProviderMessageId?: string | null;
};

export type SendResult =
  | {
      ok: true;
      providerMessageId?: string;
      /** RFC 5322 Message-ID, if the provider says what it used. */
      internetMessageId?: string;
      providerThreadId?: string;
    }
  | {
      ok: false;
      error: string;
      /** Worth trying again later: a rate limit or an outage, not a bad address. */
      retryable: boolean;
    };

export interface EmailTransport {
  readonly name: "resend" | "mailbox";
  /** The address email leaves from when the caller does not choose one. */
  readonly defaultFrom: EmailAddress;
  /** True if sending twice with one idempotency key delivers once. */
  readonly idempotent: boolean;
  send(email: OutgoingEmail, options: { idempotencyKey: string }): Promise<SendResult>;
}
