import { cleanAddress, isMachineAddress, uniqueAddresses } from "@/lib/email/addresses";
import type { EmailAddress } from "@/lib/db/schema";

// Messages as Microsoft Graph describes them, and what we can tell from one.
// Pure, so that every odd kind of email can be tested.

type Recipient = { emailAddress?: { address?: string; name?: string } };

export type GraphMessage = {
  id: string;
  "@odata.type"?: string;
  /** Present when a delta says the message has left the folder. */
  "@removed"?: { reason?: string };
  conversationId?: string;
  internetMessageId?: string;
  subject?: string | null;
  bodyPreview?: string;
  from?: Recipient | null;
  sender?: Recipient | null;
  toRecipients?: Recipient[];
  ccRecipients?: Recipient[];
  bccRecipients?: Recipient[];
  replyTo?: Recipient[];
  receivedDateTime?: string;
  sentDateTime?: string;
  isRead?: boolean;
  isDraft?: boolean;
  hasAttachments?: boolean;
  parentFolderId?: string;
  body?: { contentType?: string; content?: string };
  internetMessageHeaders?: { name: string; value: string }[];
  singleValueExtendedProperties?: { id: string; value: string }[];
};

/** Everything but the body and the headers: enough to decide whether the message is any of our business. */
export const ENVELOPE_FIELDS =
  "id,conversationId,internetMessageId,subject,bodyPreview,from,toRecipients,ccRecipients,bccRecipients,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,parentFolderId";

export type Envelope = {
  id: string;
  conversationId: string;
  internetMessageId: string | null;
  subject: string;
  preview: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc: EmailAddress[];
  bcc: EmailAddress[];
  sentAt: Date;
  isRead: boolean;
  hasAttachments: boolean;
};

const person = (r: Recipient | null | undefined): EmailAddress => ({
  email: cleanAddress(r?.emailAddress?.address ?? ""),
  name: r?.emailAddress?.name?.trim() || null,
});
const people = (list: Recipient[] | undefined) => uniqueAddresses((list ?? []).map(person));

/** The parts we use, tidied up. Null for a draft, a calendar answer ("Accepted: …") or anything incomplete. */
export function readEnvelope(message: GraphMessage): Envelope | null {
  if (message["@removed"] || message.isDraft || !message.id || !message.conversationId) return null;
  if (/eventMessageResponse/i.test(message["@odata.type"] ?? "")) return null;
  const from = person(message.from ?? message.sender);
  const sent = Date.parse(message.sentDateTime ?? "");
  const received = Date.parse(message.receivedDateTime ?? "");
  // A sender's clock can be wrong. Ours, on arrival, is the latest it can have been.
  const at = Math.min(Number.isNaN(sent) ? Infinity : sent, Number.isNaN(received) ? Infinity : received);
  if (!from.email || !Number.isFinite(at)) return null;
  return {
    id: message.id,
    conversationId: message.conversationId,
    internetMessageId: message.internetMessageId?.trim() || null,
    subject: (message.subject ?? "").trim().slice(0, 500),
    preview: (message.bodyPreview ?? "").replace(/\s+/g, " ").trim(),
    from,
    to: people(message.toRecipients),
    cc: people(message.ccRecipients),
    bcc: people(message.bccRecipients),
    sentAt: new Date(at),
    isRead: message.isRead ?? true,
    hasAttachments: message.hasAttachments ?? false,
  };
}

export type Headers = { name: string; value: string }[];

/**
 * How Outlook marks a message: PidTagSensitivity. Graph gives meetings a
 * property for it, and messages only this.
 */
const SENSITIVITY = "Integer 0x0036";
export const EXPAND_SENSITIVITY = `singleValueExtendedProperties($filter=id eq '${SENSITIVITY}')`;

/** Marked "personal" (1) or "private" (2), by whoever wrote it. "Confidential" (3) is still about work. */
export function isMarkedPrivate(message: Pick<GraphMessage, "singleValueExtendedProperties" | "internetMessageHeaders">): boolean {
  const mark = message.singleValueExtendedProperties?.find((p) => /^integer 0x0*36$/i.test(p.id))?.value;
  return mark === "1" || mark === "2" || /^\s*(personal|private)\b/i.test(header(message.internetMessageHeaders, "Sensitivity") ?? "");
}

export function header(headers: Headers | undefined, name: string): string | null {
  return headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;
}

/** Bulk mail: anything with an unsubscribe or mailing list header. */
export function isNewsletter(headers: Headers | undefined): boolean {
  return (
    header(headers, "List-Unsubscribe") !== null ||
    header(headers, "List-Id") !== null ||
    /\b(bulk|list|junk)\b/i.test(header(headers, "Precedence") ?? "")
  );
}

const AUTO_SUBJECT = /^(automatic reply|auto(matic)?[- ]?reply|autoreply|out of (the )?office)\b/i;

/** An "out of office" and the like: an answer that no person wrote, so it is not a reply. */
export function isAutoReply(subject: string, headers: Headers | undefined): boolean {
  const auto = header(headers, "Auto-Submitted");
  return (
    AUTO_SUBJECT.test(subject.trim()) ||
    (auto !== null && !/^\s*no\b/i.test(auto)) ||
    header(headers, "X-Autoreply") !== null ||
    header(headers, "X-Autorespond") !== null ||
    /auto_reply/i.test(header(headers, "Precedence") ?? "")
  );
}

/** Message ids this one answers, the nearest first. */
export function repliesTo(headers: Headers | undefined): string[] {
  const ids = (name: string) => header(headers, name)?.match(/<[^<>\s]+>/g) ?? [];
  return [...new Set([...ids("In-Reply-To"), ...ids("References").reverse()])];
}

/** A subject without the "Re:", "Fwd:" or "Undeliverable:" that mail apps put in front. For comparing. */
export function baseSubject(subject: string | null | undefined): string {
  let base = (subject ?? "").trim().toLowerCase();
  for (let before = ""; before !== base; ) {
    before = base;
    base = base.replace(/^(re|fw|fwd|aw|sv|antw|undeliverable|undelivered)(\[\d+\])?\s*:\s*/, "");
  }
  return base;
}

const MAIL_SYSTEM = /^(postmaster|mailer-?daemon|microsoftexchange[0-9a-f]{20,})@/;
const FAILED =
  /undeliver|not (be )?delivered|(delivery|message|mail)\b.{0,40}\b(fail|failed|failure)|failure notice|returned mail|returned to sender/i;
const DELAYED = /delay|not yet been delivered|will (keep|continue) (to )?try/i;

/** Looks, from its envelope, like a mail system saying that an email did not arrive. */
export function looksLikeBounce(envelope: Pick<Envelope, "from" | "subject">): boolean {
  return (
    (MAIL_SYSTEM.test(envelope.from.email) || isMachineAddress(envelope.from.email)) &&
    FAILED.test(envelope.subject) &&
    !DELAYED.test(envelope.subject)
  );
}

const FULL = "Their mailbox is full";
const EXPIRED = "Their mail server did not answer in time";
const REASONS: [RegExp, string][] = [
  [/\b5\.1\.(1|10|351)\b|(user|recipient|address|mailbox)[^.]{0,30}(unknown|not found|does not exist|doesn't exist|wasn't found|couldn't be found)|wasn't found at /i,
    "That address does not exist"],
  [/\b5\.2\.2\b|(mailbox|quota)[^.]{0,20}(full|exceeded)/i, FULL],
  [/\b4\.4\.7\b|\b5\.4\.300\b|message expired/i, EXPIRED],
  [/\b5\.1\.2\b|\b5\.4\.\d+\b|domain[^.]{0,30}(not found|does not exist|doesn't exist)/i, "Their mail server could not be found"],
  [/\b5\.7\.\d+\b|blocked|spam|rejected|not accepted/i, "Their mail system refused it"],
];

const ANY_ADDRESS = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

/**
 * Who a delivery failure is about: the recipient it names as final, or else the
 * first address in it that is not ours. Notices go on to quote the whole
 * message, so later addresses say nothing.
 */
export function failedAddress(notice: string, isOurs: (email: string) => boolean): string | null {
  const named = /Final-Recipient:\s*rfc822;\s*<?([^\s<>;]+@[^\s<>;]+)/i.exec(notice)?.[1];
  if (named) return cleanAddress(named);
  const mentioned = (notice.match(ANY_ADDRESS) ?? []).map(cleanAddress);
  return mentioned.find((a) => !isOurs(a) && !MAIL_SYSTEM.test(a)) ?? null;
}

/** Why it failed, in plain words. */
export function failureReason(notice: string): string {
  const text = notice.replaceAll("’", "'");
  return REASONS.find(([pattern]) => pattern.test(text))?.[1] ?? "It could not be delivered";
}

/** Whether an email to the same address may well get through another day. */
export const isTemporaryFailure = (reason: string): boolean => reason === FULL || reason === EXPIRED;
