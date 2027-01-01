import { describe, expect, it } from "vitest";

import { accountEvents, alertEvent } from "./events";
import type { PortalAccount, PortalAlert } from "./overview";

const now = new Date("2027-01-01T12:00:00Z");
const linked = { id: "acc", name: "Kestrel Logistics Group", organizationId: "org", ownerId: "sam" };

const account = (changes: Partial<PortalAccount> = {}): PortalAccount => ({
  externalId: "x1",
  slug: "kestrel",
  name: "Kestrel Logistics Group",
  accountType: "direct",
  parentExternalId: null,
  status: "active",
  statusReason: null,
  billingEmail: "security@kestrel.example",
  billingContactName: null,
  region: null,
  products: [{ product: "orla", metric: "active_devices", used: 50, limit: 100, state: "ok", blocked: false, trialEndsAt: null }],
  subscriptions: [],
  deployments: [],
  userCount: 1,
  lastUserSeenAt: null,
  usageState: "ok",
  arrPence: 0,
  renewsAt: null,
  externalCreatedAt: null,
  ...changes,
});
const usage = (used: number, state: PortalAccount["products"][number]["state"]) =>
  account({
    usageState: state,
    products: [{ product: "orla", metric: "active_devices", used, limit: 100, state, blocked: false, trialEndsAt: null }],
  });

describe("accountEvents", () => {
  it("takes everything as read the first time an account is seen", () => {
    const { events, conditions } = accountEvents(account({ status: "suspended" }), linked, undefined, now);
    expect(events).toEqual([]);
    expect(Object.keys(conditions)).toHaveLength(1);
  });

  it("tells once that an account was suspended, and again if it happens again", () => {
    const first = accountEvents(account({ status: "suspended" }), linked, {}, now);
    expect(first.events).toMatchObject([{ kind: "licence_alert", organizationId: "org", ownerId: "sam", href: "/licences/acc" }]);
    const second = accountEvents(account({ status: "suspended" }), linked, first.conditions, now);
    expect(second.events).toEqual([]);
    const restored = accountEvents(account(), linked, second.conditions, now);
    expect(restored).toEqual({ events: [], conditions: {} });
    const later = new Date("2027-03-01T12:00:00Z");
    const again = accountEvents(account({ status: "suspended" }), linked, restored.conditions, later);
    expect(again.events).toHaveLength(1);
    expect(again.events[0].key).not.toBe(first.events[0].key);
  });

  it("tells again when nearly full becomes full, and not when it goes back to nearly", () => {
    const near = accountEvents(usage(85, "warning"), linked, {}, now);
    expect(near.events).toHaveLength(1);
    const full = accountEvents(usage(100, "exceeded"), linked, near.conditions, now);
    expect(full.events).toHaveLength(1);
    expect(accountEvents(usage(99, "warning"), linked, full.conditions, now).events).toEqual([]);
  });
});

describe("alertEvent", () => {
  const alert = (changes: Partial<PortalAlert> = {}): PortalAlert => ({
    externalId: "a1",
    accountExternalId: "x1",
    severity: "critical",
    category: "key_compromise",
    title: "A signing key was used from a new place",
    detail: "Check it",
    acknowledgedAt: null,
    raisedAt: now,
    ...changes,
  });

  it("says who it is about when the portal does not", () => {
    expect(alertEvent(alert(), linked)?.body).toBe("Kestrel Logistics Group. Check it");
    expect(alertEvent(alert({ title: "Kestrel Logistics Group: check the key" }), linked)?.body).toBe("Check it");
  });

  it("still tells people about an alert that belongs to no account", () => {
    expect(alertEvent(alert({ accountExternalId: null }), null)).toMatchObject({ href: "/licences", organizationId: null });
  });

  it("leaves out what is not critical, is dealt with, or the CRM tells by itself", () => {
    expect(alertEvent(alert({ severity: "warning" }), linked)).toBeNull();
    expect(alertEvent(alert({ acknowledgedAt: now }), linked)).toBeNull();
    expect(alertEvent(alert({ category: "invoice_overdue" }), linked)).toBeNull();
  });
});
