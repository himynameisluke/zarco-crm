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
  /**
   * Set to answer in an existing conversation: the provider's id of the message
   * replied to. For Resend that is its Message-ID header.
   */
  replyToProviderMessageId?: string | null;
  /** Set to forward: the provider's id of the message to pass on, with its attachments. Mailboxes only. */
  forwardProviderMessageId?: string | null;
  /**
   * The earlier message, to put under ours if the provider no longer has it to
   * quote. Never tracked.
   */
  quotedHtml?: string | null;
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
      /**
       * Set when nothing is wrong with this email but the provider is taking none
       * from us. "limit" passes by itself; "account" needs a person, such as a
       * revoked key. The email stays queued and does not use up an attempt.
       */
      blocked?: "limit" | "account";
      /** With "limit": how long until it is worth asking again. */
      retryAfterMs?: number;
      /** True when nobody knows whether it went: the provider was asked and did not answer. */
      unsure?: boolean;
    };

export interface EmailTransport {
  readonly name: "resend" | "mailbox";
  /** The address email leaves from when the caller does not choose one. */
  readonly defaultFrom: EmailAddress;
  /** True if sending twice with one idempotency key delivers once. */
  readonly idempotent: boolean;
  send(email: OutgoingEmail, options: { idempotencyKey: string }): Promise<SendResult>;
}
