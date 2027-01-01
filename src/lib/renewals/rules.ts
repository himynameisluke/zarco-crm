import type { DealStage } from "@/app/(app)/deals/schema";
import { isClosed } from "@/lib/deals/transition";
import { formatDateShort } from "@/lib/format";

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

/** The word to put before the day a contract ends. Only one that renews itself "renews". */
export function endWord(
  contract: { status: string; endDate: string; autoRenew: boolean; billingPeriod: string },
  today: string,
): "Renews" | "Ends" | "Ended" {
  const renewsItself = contract.autoRenew && contract.billingPeriod !== "one_off";
  if (contract.status !== "active" || (contract.endDate < today && !renewsItself)) return "Ended";
  return renewsItself ? "Renews" : "Ends";
}

/** The last two do not end: one is work that finishes, the other starts its next term by itself. */
export type RenewalBand = "ended" | "soon" | "notice" | "later" | "one-off" | "rolling";

/** Where something that ends on a date belongs on the renewals page. */
export function bandOf(endsOn: string, noticeDays: number, today: string): "ended" | "soon" | "notice" | "later" {
  if (endsOn < today) return "ended";
  if (endsOn <= addDays(today, LAST_NOTICE_DAYS)) return "soon";
  return endsOn <= addDays(today, noticeDays) ? "notice" : "later";
}

/**
 * Whether a contract waits for somebody: it has ended or is about to, and nobody
 * has started on renewing it, or its renewal deal is won and only the renewing
 * is left. The sidebar counts these, with the same rule in lib/nav/counts.ts.
 */
export const needsSomebody = (
  contract: { endDate: string; autoRenew: boolean; billingPeriod: string },
  renewalDealStage: DealStage | null,
  noticeDays: number,
  today: string,
): boolean =>
  !contract.autoRenew &&
  contract.billingPeriod !== "one_off" &&
  contract.endDate <= addDays(today, noticeDays) &&
  (renewalDealStage === null || renewalDealStage === "won");

/**
 * Whether a contract that ended may lapse: people have known for two weeks, and
 * nobody is working on it. A renewal deal that is still open holds it back. One
 * that was won does not, or a contract nobody then renewed would hang for ever.
 */
export function mayLapse(args: { toldOn: string | null; renewalDealStage: DealStage | null; today: string }): boolean {
  if (!args.toldOn || (args.renewalDealStage && !isClosed(args.renewalDealStage))) return false;
  return daysBetween(args.toldOn, args.today) >= LAPSE_AFTER_DAYS;
}

/** What to tell people about a contract that has ended, given how its renewal deal stands. */
export function endedMessage(endedOn: string, renewalDealStage: DealStage | null, today: string): string {
  const lapses = `or it will be marked as lapsed on ${formatDateShort(addDays(today, LAPSE_AFTER_DAYS))}.`;
  const ended = `It ended on ${formatDateShort(endedOn)}.`;
  if (renewalDealStage === "won") return `${ended} Its renewal deal is won, but the contract has not been renewed. Renew it so that it counts again, ${lapses}`;
  if (renewalDealStage === "lost") return `${ended} Its renewal deal was lost. Renew it if that has changed, ${lapses}`;
  return renewalDealStage ? `${ended} Its renewal deal is still to be finished.` : `${ended} Renew it, ${lapses}`;
}

/** The same for one that is about to end. */
export function noticeMessage(autoRenew: boolean, renewalDealStage: DealStage | null): string {
  if (autoRenew) return "If anything about it should change, now is the time.";
  if (renewalDealStage === "won") return "Its renewal deal is won. Renew the contract to start the new term.";
  if (renewalDealStage === "lost") return "Its renewal deal was lost.";
  return renewalDealStage ? "There is already a renewal deal for it." : "Nobody has started on renewing it yet.";
}
