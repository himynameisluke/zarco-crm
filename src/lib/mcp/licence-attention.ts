import type { LicenceDeployment, LicenceProduct, LicenceSubscription } from "@/lib/db/schema";
import { daysUntil } from "@/lib/dates/business";

// Which licence accounts somebody should look at, and why. Pure.

const TRIAL_NOTICE_DAYS = 7;
/** Products work for 24 hours without hearing from the portal, so that is when silence matters. */
const SILENT_AFTER_MS = 24 * 60 * 60 * 1000;

export type Reason = { urgency: "now" | "soon"; reason: string };

type Account = {
  status: "active" | "trial" | "suspended" | "offboarded";
  statusReason: string | null;
  products: LicenceProduct[];
  subscriptions: LicenceSubscription[];
  deployments: LicenceDeployment[];
  renewsAt: Date | null;
};

const inDays = (days: number) =>
  days < 0 ? `${-days} days ago` : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;

/** Most urgent first. Nothing for an account that has closed. */
export function attentionReasons(account: Account, { now, renewalNoticeDays }: { now: Date; renewalNoticeDays: number }): Reason[] {
  if (account.status === "offboarded") return [];
  const reasons: Reason[] = [];
  const add = (urgency: Reason["urgency"], reason: string) => reasons.push({ urgency, reason });

  if (account.status === "suspended") add("now", `Suspended. ${account.statusReason ?? "No reason is given."}`);
  for (const p of account.products) {
    const usage = `${p.product}: ${p.used} of ${p.limit} ${p.metric.replaceAll("_", " ")} used`;
    if (p.blocked) add("now", `${p.product} is switched off for them`);
    if (p.state === "exceeded") add("now", `${usage}, and new ones are blocked`);
    if (p.state === "grace") add("now", `${usage}, still working inside the extra allowance`);
    if (p.state === "warning") add("soon", `${usage}, close to the limit`);
  }
  for (const s of account.subscriptions) {
    if (s.status === "past_due") add("now", `Payment for ${s.plan} is late`);
  }

  const trialEnds = [
    ...account.products.map((p) => p.trialEndsAt),
    ...account.subscriptions.filter((s) => s.status === "trialing").map((s) => s.periodEnd),
  ].filter((d): d is string => Boolean(d));
  const trialEnd = trialEnds.sort()[0];
  const trialDays = trialEnd ? daysUntil(new Date(trialEnd), now) : null;
  if (trialDays !== null && trialDays <= TRIAL_NOTICE_DAYS) {
    add(trialDays < 0 ? "now" : "soon", `Trial ${trialDays < 0 ? "ended" : "ends"} ${inDays(trialDays)}`);
  }
  // A trial's end is not a renewal, and a date in the past is a sync that is behind.
  const renewalDays = account.renewsAt && trialDays === null ? daysUntil(account.renewsAt, now) : null;
  if (renewalDays !== null && renewalDays >= 0 && renewalDays <= renewalNoticeDays) {
    add("soon", `Renews ${inDays(renewalDays)}`);
  }

  for (const d of account.deployments) {
    const isRunning = d.status === "active" || d.status === "healthy";
    if (isRunning && d.lastHeartbeatAt && now.getTime() - Date.parse(d.lastHeartbeatAt) > SILENT_AFTER_MS) {
      add("now", `${d.name} has stopped checking in`);
    }
  }
  return reasons.sort((a, b) => Number(b.urgency === "now") - Number(a.urgency === "now"));
}
