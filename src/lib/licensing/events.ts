import type { JobEvent } from "@/lib/notifications/events";

import type { PortalAccount, PortalAlert } from "./overview";
import { conditionsOf, COVERED_ALERTS, newConditions } from "./rules";

// What the sync tells people about accounts and alerts. Pure.

type Linked = { id: string; name: string; organizationId: string | null; ownerId: string | null };

/**
 * Compares an account with what was already true of it. `known` is undefined the
 * first time an account is seen: everything is then taken as read, so that
 * connecting the portal does not announce years of history.
 */
export function accountEvents(
  account: PortalAccount,
  linked: Linked,
  known: Record<string, string> | undefined,
  now: Date,
): { events: JobEvent[]; conditions: Record<string, string> } {
  const before = new Set(Object.keys(known ?? {}));
  const current = conditionsOf(account, before, now);
  const started = now.toISOString();
  const conditions = Object.fromEntries(current.map((c) => [c.key, known?.[c.key] ?? started]));
  const events = known
    ? newConditions(current, before).map((c): JobEvent => ({
        // With when it started, so that the same thing next year is told again.
        key: `licence:${linked.id}:${c.key}:${started}`,
        kind: "licence_alert",
        title: c.title,
        body: c.body,
        href: `/licences/${linked.id}`,
        organizationId: linked.organizationId,
        ownerId: linked.ownerId,
        metadata: { licenceAccountId: linked.id },
      }))
    : [];
  return { events, conditions };
}

/** A new critical alert, unless it is about something already covered or already dealt with. */
export function alertEvent(alert: PortalAlert, linked: Linked | null): JobEvent | null {
  if (alert.severity !== "critical" || alert.acknowledgedAt || COVERED_ALERTS.includes(alert.category)) return null;
  const detail = alert.detail ?? "A critical alert in the licensing portal.";
  const named = !linked || `${alert.title} ${detail}`.includes(linked.name);
  return {
    key: `licence-alert:${alert.externalId}`,
    kind: "licence_alert",
    title: alert.title,
    // The portal does not always say who it is about.
    body: named ? detail : `${linked.name}. ${detail}`,
    href: linked ? `/licences/${linked.id}` : "/licences",
    organizationId: linked?.organizationId ?? null,
    ownerId: linked?.ownerId ?? null,
    metadata: linked ? { licenceAccountId: linked.id } : {},
  };
}
