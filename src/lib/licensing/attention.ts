import type { Tone } from "@/components/kit/pill";
import type { LicenceDeployment, LicenceProduct, LicenceSubscription } from "@/lib/db/schema";
import { daysUntil } from "@/lib/dates/business";

import { productLabel, usageLabel } from "./labels";
import { silentDeployments, trialEnd, TRIAL_NOTICE_DAYS } from "./rules";

export type Reason = {
  kind: "suspended" | "reached" | "alert" | "overdue" | "silent" | "trial" | "near";
  /** Lower is more urgent. */
  rank: number;
  tone: Tone;
  /** A few words for a pill. */
  label: string;
  /** What is behind it, if there is more to say. */
  detail?: string;
};

type Account = {
  status: "active" | "trial" | "suspended" | "offboarded";
  statusReason: string | null;
  products: LicenceProduct[];
  subscriptions: LicenceSubscription[];
  deployments: LicenceDeployment[];
};
type Around = { criticalAlerts: string[]; overdueInvoices: { count: number; daysLate: number } };

/** Why somebody should look at this account today, the most urgent first. Empty when all is well. */
export function reasonsFor(account: Account, around: Around, now: Date): Reason[] {
  if (account.status === "offboarded") return [];
  const reasons: Reason[] = [];
  if (account.status === "suspended") {
    reasons.push({ kind: "suspended", rank: 0, tone: "crit", label: "Suspended", detail: account.statusReason ?? undefined });
  }
  for (const title of around.criticalAlerts) {
    reasons.push({ kind: "alert", rank: 1, tone: "crit", label: "Critical alert", detail: title });
  }
  for (const p of account.products) {
    const name = productLabel(p.product);
    const detail = usageLabel(p);
    if (p.state === "exceeded") reasons.push({ kind: "reached", rank: 2, tone: "crit", label: `${name} limit reached`, detail });
    if (p.state === "grace") reasons.push({ kind: "reached", rank: 3, tone: "high", label: `Over ${name} limit`, detail });
    if (p.state === "warning") reasons.push({ kind: "near", rank: 7, tone: "warn", label: `Near ${name} limit`, detail });
  }
  const { count, daysLate } = around.overdueInvoices;
  if (count > 0) {
    reasons.push({
      kind: "overdue",
      rank: 4,
      tone: "crit",
      label: count === 1 ? "Invoice overdue" : `${count} invoices overdue`,
      // The portal can call one overdue before its due date has passed.
      detail: daysLate > 0 ? `${daysLate} day${daysLate === 1 ? "" : "s"} late` : "marked as overdue in the portal",
    });
  }
  const silent = silentDeployments(account.deployments, now);
  if (silent.length > 0) {
    reasons.push({
      kind: "silent",
      rank: 5,
      tone: "high",
      label: "Stopped checking in",
      detail: silent.map((d) => d.name).join(", "),
    });
  }
  const trial = trialEnd(account);
  const days = trial ? daysUntil(new Date(trial), now) : null;
  if (days !== null && days <= TRIAL_NOTICE_DAYS) {
    const over = Date.parse(trial!) <= now.getTime();
    reasons.push({
      kind: "trial",
      rank: 6,
      tone: "warn",
      label: over ? "Trial ended" : days <= 0 ? "Trial ends today" : `Trial ends in ${days} day${days === 1 ? "" : "s"}`,
    });
  }
  return reasons.sort((a, b) => a.rank - b.rank);
}

/** The heading for a task about it, in the words somebody would use. */
export function suggestedTask(name: string, reason: Reason | undefined): string {
  switch (reason?.kind) {
    case "suspended":
      return `Talk to ${name} about their suspended account`;
    case "overdue":
      return `Chase ${name} for payment`;
    case "reached":
    case "near":
      return `Talk to ${name} about raising their limit`;
    case "silent":
      return `Find out why ${name}'s deployment has stopped checking in`;
    case "trial":
      return `Follow up ${name}'s trial`;
    case "alert":
      return `Look into the alert on ${name}`;
    default:
      return `Check in with ${name}`;
  }
}
