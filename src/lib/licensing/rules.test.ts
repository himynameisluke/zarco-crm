import { describe, expect, it } from "vitest";

import type { LicenceDeployment, LicenceProduct, LicenceSubscription } from "@/lib/db/schema";

import {
  arrPence,
  conditionsOf,
  lastSeen,
  newConditions,
  productState,
  renewsAt,
  silentDeployments,
  trialEnd,
  worstState,
} from "./rules";

const NOW = new Date("2027-01-10T12:00:00Z");

const sub = (over: Partial<LicenceSubscription> = {}): LicenceSubscription => ({
  plan: "Orla Growth 250",
  status: "active",
  interval: "annual",
  pricePence: 1_800_000,
  periodStart: "2027-01-01T00:00:00Z",
  periodEnd: "2028-01-01T00:00:00Z",
  ...over,
});
const product = (used: number, limit: number, over: Partial<LicenceProduct> = {}): LicenceProduct => ({
  product: "orla",
  metric: "active_devices",
  used,
  limit,
  state: productState(used, limit),
  trialEndsAt: null,
  blocked: false,
  ...over,
});
const deployment = (lastHeartbeatAt: string | null, status = "active"): LicenceDeployment => ({
  product: "orla",
  name: "Orla Cloud",
  url: "https://app.example",
  topology: "shared_cloud",
  status,
  lastHeartbeatAt,
});
const account = (over: object = {}) => ({
  name: "Kestrel",
  status: "active" as const,
  statusReason: null,
  products: [],
  subscriptions: [],
  deployments: [],
  ...over,
});
const keys = (conditions: { key: string }[]) => conditions.map((c) => c.key);

describe("usage state", () => {
  it("warns from 80%, and takes the portal's word for a limit that is passed", () => {
    expect(productState(199, 250)).toBe("ok");
    expect(productState(200, 250)).toBe("warning");
    expect(productState(250, 250)).toBe("warning");
    expect(productState(251, 250)).toBe("exceeded");
    expect(productState(251, 250, "grace")).toBe("grace");
    expect(productState(5, 5, "exceeded")).toBe("exceeded");
    expect(productState(0, 0)).toBe("ok");
    expect(productState(3, 0)).toBe("exceeded");
  });

  it("an account is as bad as its worst product", () => {
    expect(worstState([])).toBe("ok");
    expect(worstState([{ state: "warning" }, { state: "exceeded" }, { state: "ok" }])).toBe("exceeded");
  });
});

describe("yearly value and renewal", () => {
  it("counts monthly twelve times, and only what is live", () => {
    expect(arrPence([])).toBe(0);
    expect(arrPence([sub(), sub({ interval: "monthly", pricePence: 390_000 })])).toBe(1_800_000 + 4_680_000);
    expect(arrPence([sub({ status: "past_due" }), sub({ status: "trialing" }), sub({ status: "canceled" })])).toBe(1_800_000);
  });

  it("renews with the first yearly subscription, not the monthly one", () => {
    const monthly = sub({ interval: "monthly", periodEnd: "2027-02-01T00:00:00Z" });
    expect(renewsAt([monthly, sub(), sub({ periodEnd: "2027-09-01T00:00:00Z" })])?.toISOString()).toBe("2027-09-01T00:00:00.000Z");
    expect(renewsAt([monthly])?.toISOString()).toBe("2027-02-01T00:00:00.000Z");
    expect(renewsAt([sub({ status: "canceled" })])).toBeNull();
    expect(renewsAt([])).toBeNull();
  });
});

describe("signs of life", () => {
  it("is silent after a day without checking in, if it is meant to be running", () => {
    const quiet = "2027-01-09T11:00:00Z";
    expect(silentDeployments([deployment(quiet)], NOW)).toHaveLength(1);
    expect(silentDeployments([deployment("2027-01-09T13:00:00Z")], NOW)).toHaveLength(0);
    expect(silentDeployments([deployment(null), deployment(quiet, "suspended")], NOW)).toHaveLength(0);
  });

  it("takes the latest of people and deployments", () => {
    expect(lastSeen({ lastUserSeenAt: null, deployments: [deployment(null)] })).toBeNull();
    expect(
      lastSeen({ lastUserSeenAt: new Date("2027-01-02T00:00:00Z"), deployments: [deployment("2027-01-05T00:00:00Z")] })?.toISOString(),
    ).toBe("2027-01-05T00:00:00.000Z");
  });
});

describe("trials", () => {
  it("ends with the first product, and not at all once suspended", () => {
    const products = [product(0, 1, { trialEndsAt: "2027-01-20T00:00:00Z" }), product(0, 1, { trialEndsAt: "2027-01-15T00:00:00Z" })];
    expect(trialEnd(account({ products }))).toBe("2027-01-15T00:00:00Z");
    expect(trialEnd(account({ products, status: "suspended" }))).toBeNull();
    expect(trialEnd(account({ subscriptions: [sub({ status: "trialing", periodEnd: "2027-01-12T00:00:00Z" })] }))).toBe("2027-01-12T00:00:00Z");
  });
});

describe("conditions", () => {
  const none = new Set<string>();

  it("says a limit was reached, and does not also say it is close", () => {
    const now = conditionsOf(account({ products: [product(261, 250, { state: "grace" })] }), none, NOW);
    expect(keys(now)).toEqual(["reached:orla:active_devices", "near:orla:active_devices"]);
    expect(keys(newConditions(now, none))).toEqual(["reached:orla:active_devices"]);
    expect(now[0].title).toBe("Kestrel is over its Orla limit");
    expect(now[0].body).toContain("261 of 250 devices used (104%)");
  });

  it("does not repeat itself when usage wobbles round the limit", () => {
    const near = new Set(["near:orla:active_devices"]);
    expect(newConditions(conditionsOf(account({ products: [product(195, 250)] }), near, NOW), near)).toEqual([]);
    expect(keys(conditionsOf(account({ products: [product(195, 250)] }), near, NOW))).toEqual(["near:orla:active_devices"]);
    expect(keys(conditionsOf(account({ products: [product(195, 250)] }), none, NOW))).toEqual([]);
    expect(keys(conditionsOf(account({ products: [product(180, 250)] }), near, NOW))).toEqual([]);
  });

  it("goes from close to reached as a second event, and back down in silence", () => {
    const near = new Set(["near:orla:active_devices"]);
    const over = conditionsOf(account({ products: [product(251, 250)] }), near, NOW);
    expect(keys(newConditions(over, near))).toEqual(["reached:orla:active_devices"]);
    const both = new Set(keys(over));
    expect(newConditions(conditionsOf(account({ products: [product(210, 250)] }), both, NOW), both)).toEqual([]);
  });

  it("announces a trial in its last week, and again if it is extended", () => {
    const ending = (trialEndsAt: string) => conditionsOf(account({ status: "trial", products: [product(0, 1, { trialEndsAt })] }), none, NOW);
    expect(keys(ending("2027-01-18T12:00:00Z"))).toEqual([]);
    expect(keys(ending("2027-01-17T12:00:00Z"))).toEqual(["trial:2027-01-17"]);
    expect(ending("2027-01-09T12:00:00Z")[0].title).toBe("Kestrel's trial has ended");
  });

  it("covers suspension and silence, and says nothing about a closed account", () => {
    const state = { status: "suspended", statusReason: "Invoice unpaid", deployments: [deployment("2027-01-01T00:00:00Z")] };
    expect(keys(conditionsOf(account(state), none, NOW))).toEqual(["suspended", "silent:orla:Orla Cloud"]);
    expect(conditionsOf(account({ ...state, status: "offboarded" }), none, NOW)).toEqual([]);
  });
});
