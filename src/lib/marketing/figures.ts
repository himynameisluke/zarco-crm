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
 * How many were delivered. Only Resend reports it. Without that, what was sent
 * and did not bounce is the best there is, and `isEstimate` says so.
 */
export function deliveredCount(counts: SendCounts, isReported: boolean) {
  return isReported
    ? { value: counts.arrived, isEstimate: false }
    : { value: Math.max(counts.sent - counts.bounced, 0), isEstimate: true };
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** "1 person", "43 people". */
export const people = (n: number) => plural(n, "person", "people");
