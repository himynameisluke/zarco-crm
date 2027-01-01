import type { Tone } from "@/components/kit/pill";
import type { LicenceDeployment, LicenceProduct, LicenceSubscription } from "@/lib/db/schema";

// The portal's own words for things, in ours. Pure, so pages, notifications and
// client components can all use it.

const PRODUCTS: Record<string, string> = { orla: "Orla", zarco: "Zarco pentests" };

const METRICS: Record<string, [one: string, many: string]> = {
  active_devices: ["device", "devices"],
  pentest_runs: ["pentest run", "pentest runs"],
  workspaces: ["workspace", "workspaces"],
  api_seats: ["API seat", "API seats"],
};

export const productLabel = (product: string) => PRODUCTS[product] ?? product;

export function metricLabel(metric: string, count = 2): string {
  const words = METRICS[metric] ?? [metric.replaceAll("_", " "), metric.replaceAll("_", " ")];
  return count === 1 ? words[0] : words[1];
}

const number = (n: number) => n.toLocaleString("en-GB");

/** "261 of 250 devices" */
export function usageLabel(p: Pick<LicenceProduct, "used" | "limit" | "metric">): string {
  return `${number(p.used)} of ${number(p.limit)} ${metricLabel(p.metric, p.limit)}`;
}

/** Used against the limit as a whole number. More than 100 when over. */
export function usagePercent(p: Pick<LicenceProduct, "used" | "limit">): number {
  if (p.limit <= 0) return p.used > 0 ? 100 : 0;
  return Math.round((p.used / p.limit) * 100);
}

export const ACCOUNT_STATUSES = [
  { value: "active", label: "Active", tone: "ok" },
  { value: "trial", label: "Trial", tone: "info" },
  { value: "suspended", label: "Suspended", tone: "crit" },
  { value: "offboarded", label: "Closed", tone: "neutral" },
] as const;

const SUBSCRIPTION_STATUSES: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "ok" },
  trialing: { label: "Trial", tone: "info" },
  past_due: { label: "Payment late", tone: "crit" },
  canceled: { label: "Cancelled", tone: "neutral" },
};

export const subscriptionStatus = (s: LicenceSubscription) =>
  SUBSCRIPTION_STATUSES[s.status] ?? { label: s.status, tone: "neutral" as Tone };

const DEPLOYMENT_STATUSES: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Running", tone: "ok" },
  healthy: { label: "Running", tone: "ok" },
  pending: { label: "Not started", tone: "neutral" },
  provisioning: { label: "Being set up", tone: "info" },
  suspended: { label: "Suspended", tone: "crit" },
  decommissioned: { label: "Switched off", tone: "neutral" },
};

export const deploymentStatus = (d: LicenceDeployment) =>
  DEPLOYMENT_STATUSES[d.status] ?? { label: d.status, tone: "neutral" as Tone };

export const topologyLabel = (topology: string) =>
  topology.startsWith("dedicated") ? "Their own servers" : "Shared cloud";
