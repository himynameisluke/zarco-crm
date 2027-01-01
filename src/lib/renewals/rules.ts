import { addDays } from "./dates";

// When a contract needs somebody, and what the daily job may do by itself. Pure.

type Dates = { startDate: string; endDate: string; autoRenew: boolean };

export const LAST_NOTICE_DAYS = 30;
/** How long after being told that a contract has ended before it lapses by itself. */
export const LAPSE_AFTER_DAYS = 14;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * Which warning is due: the first at the workspace's notice period, the last at
 * 30 days. Null when none is, or the contract has already ended.
 *
 * A contract that renews itself every month would otherwise be announced every
 * month for ever, so a term shorter than the warning gets none.
 */
export function noticeDue(contract: Dates, noticeDays: number, today: string): "first" | "last" | null {
  const left = daysBetween(today, contract.endDate);
  if (left < 0 || left > Math.max(noticeDays, LAST_NOTICE_DAYS)) return null;
  const last = left <= LAST_NOTICE_DAYS && noticeDays > LAST_NOTICE_DAYS;
  if (!last && left > noticeDays) return null;
  const warning = last ? LAST_NOTICE_DAYS : noticeDays;
  const term = daysBetween(contract.startDate, contract.endDate);
  return contract.autoRenew && term <= warning + 2 ? null : last ? "last" : "first";
}

export type RenewalBand = "ended" | "soon" | "notice" | "later";

/** Where something that ends on a date belongs on the renewals page. */
export function bandOf(endsOn: string, noticeDays: number, today: string): RenewalBand {
  if (endsOn < today) return "ended";
  if (endsOn <= addDays(today, LAST_NOTICE_DAYS)) return "soon";
  return endsOn <= addDays(today, noticeDays) ? "notice" : "later";
}

/** Whether a contract that ended may lapse: people have known for two weeks, and nobody is working on it. */
export function mayLapse(args: { toldOn: string | null; renewalDealStage: string | null; today: string }): boolean {
  if (!args.toldOn || (args.renewalDealStage && args.renewalDealStage !== "lost")) return false;
  return daysBetween(args.toldOn, args.today) >= LAPSE_AFTER_DAYS;
}
