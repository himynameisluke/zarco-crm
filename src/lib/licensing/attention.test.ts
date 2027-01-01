import { describe, expect, it } from "vitest";

import { reasonsFor, suggestedTask } from "./attention";

const NOW = new Date("2027-01-10T12:00:00Z");
const quiet = { criticalAlerts: [], overdueInvoices: { count: 0, daysLate: 0 } };
const account = (over: object = {}) => ({
  status: "active" as const,
  statusReason: null,
  products: [],
  subscriptions: [],
  deployments: [],
  ...over,
});
const product = (state: string, trialEndsAt: string | null = null) => ({
  product: "orla", metric: "active_devices", limit: 250, used: 240, state, trialEndsAt, blocked: false,
});

describe("what needs attention", () => {
  it("is nothing when all is well, or the account is closed", () => {
    expect(reasonsFor(account({ products: [product("ok")] }), quiet, NOW)).toEqual([]);
    expect(reasonsFor(account({ status: "offboarded", products: [product("exceeded")] }), quiet, NOW)).toEqual([]);
  });

  it("puts the worst first", () => {
    const reasons = reasonsFor(
      account({
        status: "suspended",
        statusReason: "Invoice unpaid",
        products: [product("warning"), product("grace")],
        deployments: [{ product: "orla", name: "Orla Cloud", url: "", topology: "", status: "active", lastHeartbeatAt: "2027-01-01T00:00:00Z" }],
      }),
      { criticalAlerts: ["Key rejected"], overdueInvoices: { count: 2, daysLate: 48 } },
      NOW,
    );
    expect(reasons.map((r) => r.kind)).toEqual(["suspended", "alert", "reached", "overdue", "silent", "near"]);
    expect(reasons[3]).toMatchObject({ label: "2 invoices overdue", detail: "48 days late" });
  });

  it("does not call an invoice late that the portal marked overdue before its due date", () => {
    const [reason] = reasonsFor(account(), { criticalAlerts: [], overdueInvoices: { count: 1, daysLate: 0 } }, NOW);
    expect(reason).toMatchObject({ kind: "overdue", detail: "marked as overdue in the portal" });
  });

  it("counts a trial down by the day", () => {
    const label = (end: string) => reasonsFor(account({ status: "trial", products: [product("ok", end)] }), quiet, NOW)[0]?.label;
    expect(label("2027-01-18T00:00:00Z")).toBeUndefined();
    expect(label("2027-01-17T00:00:00Z")).toBe("Trial ends in 7 days");
    expect(label("2027-01-11T00:00:00Z")).toBe("Trial ends in 1 day");
    expect(label("2027-01-10T20:00:00Z")).toBe("Trial ends today");
    expect(label("2027-01-09T20:00:00Z")).toBe("Trial ended");
  });

  it("suggests a task in plain words", () => {
    expect(suggestedTask("Kestrel", undefined)).toBe("Check in with Kestrel");
    expect(suggestedTask("Kestrel", reasonsFor(account({ products: [product("warning")] }), quiet, NOW)[0])).toBe("Talk to Kestrel about raising their limit");
  });
});
