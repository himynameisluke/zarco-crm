// The figures on a campaign or a sequence step. Pure.

/** What the database counts, each a number of emails. */
export type SendCounts = {
  /** Everyone it was for. */
  total: number;
  waiting: number;
  notSent: number;
  sent: number;
  /** Of those sent, the ones nobody could confirm. See lib/email/outcome.ts. */
  unconfirmed: number;
  /** Known to have arrived: reported delivered, or opened, clicked or answered. */
  arrived: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  optedOut: number;
};

/**
 * A percentage that does not mislead: a dash when there is nothing to compare
 * with, never "0%" for something that happened, never "100%" while one is missing.
 */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "—";
  if (part <= 0) return "0%";
  if (part >= whole) return "100%";
  const rounded = Math.round((part / whole) * 100);
  if (rounded === 0) return "<1%";
  return `${Math.min(rounded, 99)}%`;
}

/**
 * How many were delivered, and what the other percentages are a share of.
 * Resend says what arrived, and what bounced, once its reports are set up, and
 * nothing at all before: `value` is then null, and the share is of what was
 * sent. A mailbox is told about a bounce, so the rest is a fair estimate.
 */
export function deliveredCount(
  counts: SendCounts,
  transport: string,
  hasReports: boolean,
): { value: number | null; isEstimate: boolean; of: number; word: "delivered" | "sent" } {
  if (transport !== "resend") {
    const value = Math.max(counts.sent - counts.bounced, 0);
    return { value, isEstimate: true, of: value, word: "delivered" };
  }
  return hasReports
    ? { value: counts.arrived, isEstimate: false, of: counts.arrived, word: "delivered" }
    : { value: null, isEstimate: false, of: counts.sent, word: "sent" };
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** "1 person", "43 people". */
export const people = (n: number) => plural(n, "person", "people");
