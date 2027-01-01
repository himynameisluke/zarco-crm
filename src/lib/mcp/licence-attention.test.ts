import { describe, expect, it } from "vitest";

import { attentionReasons } from "./licence-attention";

const now = new Date("2027-01-10T12:00:00Z");
const context = { now, renewalNoticeDays: 90 };
const product = (state: "ok" | "warning" | "grace" | "exceeded", more = {}) => ({
  product: "orla",
  metric: "active_devices",
  limit: 10,
  used: 9,
  state,
  trialEndsAt: null,
  blocked: false,
  ...more,
});
const account = (more = {}) => ({
  status: "active" as const,
  statusReason: null,
  products: [product("ok")],
  subscriptions: [],
  deployments: [],
  renewsAt: null,
  ...more,
});
const why = (more: object) => attentionReasons({ ...account(), ...more }, context).map((r) => r.reason);

describe("attentionReasons", () => {
  it("says nothing about an account that is fine, or has closed", () => {
    expect(why({})).toEqual([]);
    expect(why({ status: "offboarded", products: [product("exceeded")] })).toEqual([]);
  });

  it("puts what is urgent first", () => {
    const reasons = attentionReasons({ ...account(), products: [product("warning"), product("exceeded")] }, context);
    expect(reasons.map((r) => r.urgency)).toEqual(["now", "soon"]);
  });

  it("gives the reason for a suspension", () => {
    expect(why({ status: "suspended", statusReason: "Overdue invoice" })).toEqual(["Suspended. Overdue invoice"]);
  });

  it("mentions a trial only in its last week, and after it", () => {
    const trial = (trialEndsAt: string) => ({ products: [product("ok", { trialEndsAt })] });
    expect(why(trial("2027-01-20T00:00:00Z"))).toEqual([]);
    expect(why(trial("2027-01-11T09:00:00Z"))).toEqual(["Trial ends tomorrow"]);
    expect(why(trial("2027-01-01T09:00:00Z"))).toEqual(["Trial ended 9 days ago"]);
  });

  it("mentions a renewal within the workspace's notice, but not one that has passed", () => {
    expect(why({ renewsAt: new Date("2027-02-09T12:00:00Z") })).toEqual(["Renews in 30 days"]);
    expect(why({ renewsAt: new Date("2027-08-09T12:00:00Z") })).toEqual([]);
    expect(why({ renewsAt: new Date("2027-01-01T12:00:00Z") })).toEqual([]);
  });

  it("notices a deployment that went quiet, but not one still being set up", () => {
    const deployment = (lastHeartbeatAt: string | null) => ({
      deployments: [{ product: "orla", name: "Main", url: "", topology: "", status: "healthy", lastHeartbeatAt }],
    });
    expect(why(deployment("2027-01-08T12:00:00Z"))).toEqual(["Main has stopped checking in"]);
    expect(why(deployment("2027-01-10T11:00:00Z"))).toEqual([]);
    expect(why(deployment(null))).toEqual([]);
  });
});
