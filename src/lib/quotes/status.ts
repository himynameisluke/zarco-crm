import type { Tone } from "@/components/kit/pill";
import { businessDateString } from "@/lib/dates/business";

// Pure, so the browser, the server and the tests share it.

export const QUOTE_STATUSES = ["draft", "sent", "viewed", "accepted", "declined", "expired"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
};

export const QUOTE_STATUS_TONE: Record<QuoteStatus, Tone> = {
  draft: "neutral",
  sent: "info",
  viewed: "petal",
  accepted: "ok",
  declined: "crit",
  expired: "warn",
};

/** Whether the "valid until" day is over, in UK time. The quote is good all through that day. */
export function isPastValidUntil(validUntil: string | null, now: Date = new Date()): boolean {
  return Boolean(validUntil) && (validUntil as string) < businessDateString(now);
}

/**
 * The status to show and to act on. Nothing changes the stored status on the
 * day a quote runs out, so an open quote past its date is worked out here.
 * `statusIs` in queries.ts is the same rule in SQL.
 *
 * "expired" is stored only for a quote that a newer version has replaced.
 */
export function quoteStatus(
  quote: { status: QuoteStatus; validUntil: string | null },
  now: Date = new Date(),
): QuoteStatus {
  const open = quote.status === "sent" || quote.status === "viewed";
  return open && isPastValidUntil(quote.validUntil, now) ? "expired" : quote.status;
}

/** What can be done to a quote now. The writes check again in SQL. */
export function quoteActions(status: QuoteStatus) {
  return {
    edit: status === "draft",
    send: status === "draft",
    share: status !== "draft",
    revise: status === "sent" || status === "viewed" || status === "declined" || status === "expired",
    withdraw: status === "sent" || status === "viewed" || status === "expired",
    remove: status !== "accepted",
  };
}
