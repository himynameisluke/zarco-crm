import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readOverview } from "./overview";
import { PortalError } from "./portal";

// The shape the portal sends, cut down to what we read plus one field we do not.
const account = (over: object = {}) => ({
  id: "acc-1",
  slug: "kestrel",
  name: "Kestrel Logistics Group",
  accountType: "direct",
  parentAccountId: null,
  status: "active",
  suspendedReason: null,
  billingEmail: "security@kestrellogistics.co.uk",
  billingContactName: null,
  dataRegion: "eu-west-2",
  createdAt: "2026-01-01T00:00:00.000Z",
  somethingNew: { nested: true },
  entitlements: [
    { product: "zarco", metric: "pentest_runs", effectiveLimit: 5, effectiveUsage: 5, overageState: "exceeded", trialExpiresAt: null, killSwitch: false },
  ],
  subscriptions: [
    { planId: "plan-1", planName: "Zarco Pentest Annual 5", status: "active", periodStart: "2027-01-01T00:00:00.000Z", periodEnd: "2028-01-01T00:00:00.000Z" },
  ],
  deployments: [
    { product: "zarco", displayName: "Zarco Cloud", baseUrl: "https://app.example", topology: "shared_cloud", provisioningStatus: "active", lastHeartbeatAt: null },
  ],
  users: [
    { status: "active", lastSeenAt: "2026-12-30T10:00:00.000Z" },
    { status: "active", lastSeenAt: null },
    { status: "revoked", lastSeenAt: "2026-12-31T10:00:00.000Z" },
  ],
  ...over,
});
const invoice = (over: object = {}) => ({
  id: "inv-1",
  invoiceNumber: "ZRC-2026-0001",
  accountId: "acc-1",
  accountName: "Kestrel Logistics Group",
  status: "issued",
  currency: "GBP",
  issueDate: "2026-06-30T23:30:00.000Z",
  dueDate: "2026-07-30T23:30:00.000Z",
  subtotalPence: 100_000,
  overagePence: 5_000,
  vatPence: 21_000,
  totalPence: 126_000,
  amountPaidPence: 0,
  paidAt: null,
  poNumber: "",
  lineItems: [{ description: "Licence", quantity: 1, unitPricePence: 105_000, totalPence: 105_000 }],
  payments: [],
  ...over,
});
const answer = (over: object = {}) => ({
  accounts: [account()],
  plans: [{ id: "plan-1", name: "Zarco Pentest Annual 5", billingInterval: "annual", priceGbpPence: 1_250_000 }],
  billing: { invoices: [invoice()] },
  opsAlerts: [{ id: "al-1", accountId: "acc-1", severity: "critical", category: "hard_cap", title: "Cap", detail: "", acknowledgedAt: null, createdAt: "2027-01-01T00:00:00.000Z" }],
  ...over,
});
const messageOf = (value: unknown) => {
  try {
    readOverview(value);
  } catch (error) {
    expect(error).toBeInstanceOf(PortalError);
    return (error as Error).message;
  }
  throw new Error("expected it to be refused");
};

describe("reading the portal's answer", () => {
  it("turns accounts, invoices and alerts into our own shapes", () => {
    const { accounts, invoices, alerts, problems } = readOverview(answer());
    expect(problems).toEqual([]);
    expect(accounts.records[0]).toMatchObject({
      externalId: "acc-1",
      usageState: "exceeded",
      arrPence: 1_250_000,
      renewsAt: new Date("2028-01-01T00:00:00Z"),
      userCount: 2,
      lastUserSeenAt: new Date("2026-12-30T10:00:00Z"),
    });
    expect(accounts.records[0]).not.toHaveProperty("somethingNew");
    expect(invoices.records[0]).toMatchObject({
      issueDate: "2026-07-01", // half past midnight in the UK's summer
      subtotalPence: 105_000,
      poNumber: null,
    });
    expect(alerts.records[0]).toMatchObject({ severity: "critical", detail: null });
  });

  it("accepts a portal with nothing in it", () => {
    const empty = readOverview({ accounts: [], plans: [], billing: { invoices: [] }, opsAlerts: [] });
    expect(empty.accounts.records).toEqual([]);
    expect(empty.problems).toEqual([]);
  });

  it("names the section that is missing, and does not accept half an answer", () => {
    expect(messageOf({ ...answer(), billing: {} })).toContain("without its invoices");
    expect(messageOf({ accounts: [account()] })).toContain("plans or invoices or alerts");
    for (const nonsense of [null, [], "hello", 4, {}, { error: "no" }]) expect(messageOf(nonsense)).toContain("not the licensing portal");
  });

  it("skips one record it cannot read, says which and why, and keeps the rest", () => {
    const { accounts, problems } = readOverview(answer({ accounts: [account(), account({ id: "acc-2", name: "Broken Ltd", entitlements: undefined })] }));
    expect(accounts.records.map((a) => a.externalId)).toEqual(["acc-1"]);
    expect(accounts.unreadable).toEqual(["acc-2"]);
    expect(accounts.incomplete).toBe(false);
    expect(problems).toEqual(["Could not read the account “Broken Ltd”: entitlements is missing."]);
  });

  it("knows when it cannot even tell which record was broken", () => {
    const { invoices, problems } = readOverview(answer({ billing: { invoices: [invoice(), null, invoice({ id: 7 })] } }));
    expect(invoices.incomplete).toBe(true);
    expect(problems).toHaveLength(2);
  });

  it("refuses when no account at all can be read", () => {
    expect(messageOf(answer({ accounts: [account({ status: "paused" })] }))).toContain("status is not in a form the CRM knows");
  });

  it("counts a plan without a price as nothing, and says so", () => {
    const { accounts, problems } = readOverview(answer({ plans: [] }));
    expect(accounts.records[0].arrPence).toBe(0);
    expect(problems[0]).toContain("has no price");
  });

  it("takes money only as whole pence", () => {
    for (const totalPence of ["126000", 1260.5, 1e20, null]) {
      expect(readOverview(answer({ billing: { invoices: [invoice({ totalPence })] } })).invoices.unreadable).toEqual(["inv-1"]);
    }
  });
});
