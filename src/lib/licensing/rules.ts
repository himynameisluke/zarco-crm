import type { LicenceDeployment, LicenceProduct, LicenceSubscription } from "@/lib/db/schema";
import { businessDateString, daysUntil } from "@/lib/dates/business";
import { formatDateShort, formatDateTime } from "@/lib/format";

import { productLabel, usageLabel, usagePercent } from "./labels";

// What the numbers from the portal mean. Everything that decides "near the
// limit", "trial ending" or "gone quiet" is here, so that the notification, the
// list and the company page can never disagree.

/** "Nearly full" starts here, a little before the portal's own 85%. */
const NEAR_PERCENT = 80;
/** Once warned, usage has to fall below these before the same warning can be given again. */
const NEAR_CLEARS_BELOW = 75;
const REACHED_CLEARS_BELOW = 95;
export const TRIAL_NOTICE_DAYS = 7;
/** Kinds of alert about things the CRM works out for itself, so they are not news a second time. */
export const COVERED_ALERTS = ["invoice_overdue", "stale_heartbeat", "trial_expiring", "grace_overage", "hard_cap"];
/** Products keep working for 24 hours without hearing from the portal, so that is when silence matters. */
export const SILENT_AFTER_HOURS = 24;

type UsageState = LicenceProduct["state"];
const SEVERITY: UsageState[] = ["ok", "warning", "grace", "exceeded"];

/** The state of one product: what the portal says, with our earlier warning level. */
export function productState(used: number, limit: number, reported?: UsageState): UsageState {
  if (reported === "grace" || reported === "exceeded") return reported;
  if (used > limit) return "exceeded";
  if (reported === "warning") return "warning";
  return limit > 0 && (used / limit) * 100 >= NEAR_PERCENT ? "warning" : "ok";
}

export function worstState(products: Pick<LicenceProduct, "state">[]): UsageState {
  return products.reduce<UsageState>(
    (worst, p) => (SEVERITY.indexOf(p.state) > SEVERITY.indexOf(worst) ? p.state : worst),
    "ok",
  );
}

/** A subscription the customer is signed up to and owes for. A trial is not one, and nor is a cancelled one. */
export const isLiveSubscription = (s: Pick<LicenceSubscription, "status">) =>
  s.status === "active" || s.status === "past_due";

export const yearlyPence = (s: Pick<LicenceSubscription, "interval" | "pricePence">) =>
  s.interval === "monthly" ? s.pricePence * 12 : s.pricePence;

export function arrPence(subscriptions: LicenceSubscription[]): number {
  return subscriptions.filter(isLiveSubscription).reduce((sum, s) => sum + yearlyPence(s), 0);
}

/**
 * When somebody next has to renew. A monthly subscription rolls over by itself
 * every few weeks, so it only counts when there is nothing longer.
 */
export function renewsAt(subscriptions: LicenceSubscription[]): Date | null {
  const live = subscriptions.filter((s) => isLiveSubscription(s) || s.status === "trialing");
  const annual = live.filter((s) => s.interval === "annual");
  const ends = (annual.length ? annual : live).map((s) => Date.parse(s.periodEnd));
  return ends.length ? new Date(Math.min(...ends)) : null;
}

type Account = {
  name: string;
  status: "active" | "trial" | "suspended" | "offboarded";
  statusReason: string | null;
  products: LicenceProduct[];
  subscriptions: LicenceSubscription[];
  deployments: LicenceDeployment[];
};

/** When the account's trial ends, or null if it is not on one. */
export function trialEnd(account: Pick<Account, "status" | "products" | "subscriptions">): string | null {
  if (account.status === "suspended" || account.status === "offboarded") return null;
  const ends = [
    ...account.products.map((p) => p.trialEndsAt),
    ...account.subscriptions.filter((s) => s.status === "trialing").map((s) => s.periodEnd),
  ].filter((d): d is string => Boolean(d));
  return ends.sort()[0] ?? null;
}

/** Deployments that used to check in and have gone quiet. One that never has is still being set up. */
export function silentDeployments(deployments: LicenceDeployment[], now: Date): LicenceDeployment[] {
  const running = (d: LicenceDeployment) => d.status === "active" || d.status === "healthy";
  return deployments.filter(
    (d) =>
      running(d) &&
      d.lastHeartbeatAt !== null &&
      now.getTime() - Date.parse(d.lastHeartbeatAt) > SILENT_AFTER_HOURS * 3_600_000,
  );
}

/** The last sign of life: a person signing in, or a deployment checking in. */
export function lastSeen(account: {
  lastUserSeenAt: Date | null;
  deployments: LicenceDeployment[];
}): Date | null {
  const times = [
    account.lastUserSeenAt?.getTime(),
    ...account.deployments.map((d) => (d.lastHeartbeatAt ? Date.parse(d.lastHeartbeatAt) : undefined)),
  ].filter((t): t is number => t !== undefined && !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)) : null;
}

export type Condition = { key: string; title: string; body: string };

/**
 * What is true of an account now that somebody should hear about when it
 * starts. `known` is what was already true last time: it lets usage that wobbles
 * around a limit count as one event rather than one a day.
 */
export function conditionsOf(account: Account, known: ReadonlySet<string>, now: Date): Condition[] {
  const found: Condition[] = [];
  if (account.status === "offboarded") return found;

  if (account.status === "suspended") {
    found.push({
      key: "suspended",
      title: `${account.name} has been suspended`,
      body: account.statusReason ?? "The licensing portal does not give a reason.",
    });
  }

  for (const p of account.products) {
    const percent = usagePercent(p);
    const reachedKey = `reached:${p.product}:${p.metric}`;
    const nearKey = `near:${p.product}:${p.metric}`;
    const reached = p.state === "grace" || p.state === "exceeded";
    const usage = `${usageLabel(p)} used (${percent}%).`;
    if (reached || (known.has(reachedKey) && percent >= REACHED_CLEARS_BELOW)) {
      found.push({
        key: reachedKey,
        title:
          p.used > p.limit
            ? `${account.name} is over its ${productLabel(p.product)} limit`
            : `${account.name} has reached its ${productLabel(p.product)} limit`,
        body: p.state === "grace" ? `${usage} Still working, inside the extra allowance.` : `${usage} New ones are blocked.`,
      });
    }
    if (reached || p.state === "warning" || (known.has(nearKey) && percent >= NEAR_CLEARS_BELOW)) {
      found.push({
        key: nearKey,
        title: `${account.name} is close to its ${productLabel(p.product)} limit`,
        body: usage,
      });
    }
  }

  const trial = trialEnd(account);
  if (trial && daysUntil(new Date(trial), now) <= TRIAL_NOTICE_DAYS) {
    const over = Date.parse(trial) <= now.getTime();
    found.push({
      // The date is part of the key, so a trial that is extended is announced again when it next runs out.
      key: `trial:${businessDateString(new Date(trial))}`,
      title: over ? `${account.name}'s trial has ended` : `${account.name}'s trial is about to end`,
      body: `${over ? "It ended on" : "It ends on"} ${formatDateShort(trial)}.`,
    });
  }

  for (const d of silentDeployments(account.deployments, now)) {
    found.push({
      key: `silent:${d.product}:${d.name}`,
      title: `${d.name} has stopped checking in`,
      body: `${account.name}. Last heard from ${formatDateTime(d.lastHeartbeatAt)}.`,
    });
  }
  return found;
}

/** The conditions that have just started and are worth saying. Reaching a limit says it all, so "close to it" is dropped. */
export function newConditions(current: Condition[], known: ReadonlySet<string>): Condition[] {
  const fresh = current.filter((c) => !known.has(c.key));
  const reached = new Set(current.filter((c) => c.key.startsWith("reached:")).map((c) => c.key.slice(8)));
  return fresh.filter((c) => !(c.key.startsWith("near:") && reached.has(c.key.slice(5))));
}
