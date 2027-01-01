import { describe, expect, test } from "vitest";

import { dealFixture as deal } from "@/lib/deals/deal.fixture";

import {
  averageValue,
  byOwner,
  bySource,
  byStage,
  closedByBucket,
  daysToClose,
  forecast,
  funnel,
  pipeline,
  reasonsLost,
  results,
  winRate,
} from "./metrics";
import { periodBuckets } from "./period";

const at = (iso: string) => new Date(iso);
const JANUARY = { from: "2027-01-01", to: "2027-01-31" };

describe("results", () => {
  const deals = [
    deal({ stage: "won", valuePence: 1_000_000, closeDate: "2027-01-31", createdAt: at("2027-01-01T09:00:00Z") }),
    deal({ stage: "won", valuePence: null, closeDate: "2027-01-01", createdAt: at("2026-12-22T09:00:00Z") }),
    deal({ stage: "won", valuePence: 500_000, currency: "EUR", closeDate: "2027-01-15", createdAt: at("2027-01-20T09:00:00Z") }),
    // Won last year and edited since. It must stay in last year.
    deal({ stage: "won", valuePence: 5_000_000, closeDate: "2026-03-01", stageChangedAt: at("2027-01-10T09:00:00Z") }),
    deal({ stage: "lost", valuePence: 200_000, closeDate: "2027-01-10" }),
    deal({ stage: "proposal", valuePence: 900_000, closeDate: "2027-01-10" }),
  ];
  const january = results(deals, JANUARY);

  test("counts by the day a deal closed", () => {
    expect(january.won).toEqual({
      count: 3,
      unpriced: 1,
      value: [
        { currency: "GBP", pence: 1_000_000 },
        { currency: "EUR", pence: 500_000 },
      ],
    });
    expect(january.lost.count).toBe(1);
    expect(january.winRate).toBe(0.75);
  });
  test("an average ignores deals with no value, and deals added after they were won", () => {
    expect(averageValue([{ valuePence: 100 }, { valuePence: null }, { valuePence: 201 }])).toBe(151);
    expect(averageValue([{ valuePence: null }])).toBeNull();
    expect(january.daysToClose).toBe(20); // 30 and 10; the third was added five days late
    expect(daysToClose([])).toBeNull();
  });
  test("no win rate until something is decided", () => {
    expect(winRate(0, 0)).toBeNull();
    expect(winRate(0, 3)).toBe(0);
  });
  test("bars add up to the period", () => {
    const { buckets } = periodBuckets(JANUARY);
    const pounds = deals.filter((d) => d.currency === "GBP");
    const bars = closedByBucket(pounds, buckets);
    expect(bars.reduce((n, b) => n + b.wonCount, 0)).toBe(2);
    expect(bars.reduce((n, b) => n + b.wonPence, 0)).toBe(1_000_000);
    expect(bars.reduce((n, b) => n + b.lostPence, 0)).toBe(200_000);
  });
});

describe("pipeline and forecast", () => {
  const TODAY = "2027-01-31";
  const deals = [
    deal({ stage: "negotiation", valuePence: 2_000_000, closeDate: "2026-12-01" }),
    deal({ stage: "proposal", valuePence: 1_000_000, closeDate: "2027-01-31", probability: 90 }),
    deal({ stage: "lead", valuePence: 500_000, closeDate: "2027-02-01" }),
    deal({ stage: "qualified", valuePence: 300_000, closeDate: "2027-06-30" }),
    deal({ stage: "qualified", valuePence: 240_000, closeDate: "2028-06-01" }),
    deal({ stage: "lead", valuePence: 70_000 }),
    deal({ stage: "lead" }),
    deal({ stage: "won", valuePence: 9_900_000, closeDate: "2027-01-31" }),
  ];
  const rows = forecast(deals, TODAY);

  test("every open deal is in exactly one row, so the rows add up", () => {
    const whole = pipeline(deals);
    const sum = (key: "count" | "valuePence" | "weightedPence") => rows.reduce((n, r) => n + r[key], 0);
    expect(sum("count")).toBe(whole.count);
    expect([{ currency: "GBP", pence: sum("valuePence") }]).toEqual(whole.value);
    expect([{ currency: "GBP", pence: sum("weightedPence") }]).toEqual(whole.weighted);
  });
  test("overdue, later and undated have rows of their own", () => {
    expect(rows.map((r) => [r.label, r.count])).toEqual([
      ["Overdue", 1], ["Jan 2027", 1], ["Feb 2027", 1], ["Mar 2027", 0], ["Apr 2027", 0],
      ["May 2027", 0], ["Jun 2027", 1], ["Later", 1], ["No date", 2],
    ]);
    expect(rows.find((r) => r.key === "later")?.close).toBe("2027-07-01..");
  });
  test("by stage and by owner", () => {
    expect(byStage(deals).map((s) => s.count)).toEqual([3, 2, 1, 1]);
    const owned = byOwner([...deals, deal({ ownerId: "a", ownerName: "Alex", valuePence: 1 })]);
    expect(owned.map((o) => [o.name, o.count])).toEqual([["Nobody", 7], ["Alex", 1]]);
  });
  test("nothing at all", () => {
    expect(pipeline([])).toEqual({ count: 0, value: [], unpriced: 0, weighted: [] });
    expect(forecast([], TODAY).every((r) => r.count === 0)).toBe(true);
  });
});

describe("funnel", () => {
  const move = (dealId: string, fromStage: string | null, toStage: string) => ({ dealId, fromStage, toStage });

  test("counts how far each deal got, and never rises", () => {
    const won = deal({ stage: "won" });
    const lostAtProposal = deal({ stage: "lost" });
    const backToLead = deal({ stage: "lead" });
    const fresh = deal({ stage: "lead" });
    const steps = funnel(
      [won, lostAtProposal, backToLead, fresh],
      [
        move(won.id, "lead", "won"),
        move(lostAtProposal.id, "lead", "proposal"),
        move(lostAtProposal.id, "proposal", "lost"),
        move(backToLead.id, "lead", "qualified"),
        move(backToLead.id, "qualified", "lead"),
        move("another deal", "lead", "won"),
      ],
    );
    expect(steps.map((s) => s.reached)).toEqual([4, 3, 2, 1, 1]);
    expect(steps.map((s) => [s.open, s.lost, s.movedOn])).toEqual([[1, 0, 3], [1, 0, 2], [0, 1, 1], [0, 0, 1], [1, 0, 0]]);
  });
  test("a win that was undone is not a win", () => {
    const d = deal({ stage: "proposal" });
    const steps = funnel([d], [move(d.id, "negotiation", "won"), move(d.id, "won", "proposal")]);
    expect(steps.map((s) => s.reached)).toEqual([1, 1, 1, 1, 0]);
  });
  test("a deal added as lost, with no history, got no further than the start", () => {
    expect(funnel([deal({ stage: "lost" })], []).map((s) => s.lost)).toEqual([1, 0, 0, 0, 0]);
  });
});

describe("why and where from", () => {
  test("reasons, most common first", () => {
    const lost = ["Price", "too expensive", null, "Competitor: Acme"].map((lostReason) => deal({ stage: "lost", lostReason, valuePence: 100 }));
    expect(reasonsLost(lost)).toEqual([
      { label: "Price", count: 2, valuePence: 200 },
      { label: "Competitor", count: 1, valuePence: 100 },
      { label: "Not recorded", count: 1, valuePence: 100 },
    ]);
  });
  test("sources by what they won, losses included", () => {
    const won = [deal({ stage: "won", leadSource: "referral", valuePence: 500 })];
    const lost = [deal({ stage: "lost", leadSource: "referral" }), deal({ stage: "lost", leadSource: null })];
    expect(bySource(won, lost)).toEqual([
      { source: "referral", label: "Referral", won: 1, lost: 1, winRate: 0.5, wonPence: 500 },
      { source: "none", label: "Not recorded", won: 0, lost: 1, winRate: 0, wonPence: 0 },
    ]);
  });
});
