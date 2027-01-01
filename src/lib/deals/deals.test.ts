import { describe, expect, test } from "vitest";

import { boardColumns, moveCard } from "./board";
import { dealFixture as deal } from "./deal.fixture";
import { dealsHref, matchesDeal, parseDealFilters, parseRange, sortDeals, type DealFilters } from "./filters";
import { dealHealth } from "./health";
import { addUp, formatTotals } from "./totals";
import { dealWeight, weightedPence } from "./weights";

const ALEX = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2027-01-31T12:00:00Z");
const at = (iso: string) => new Date(iso);

describe("weights", () => {
  test("the stage decides unless somebody has said otherwise", () => {
    expect(weightedPence(deal({ stage: "proposal", valuePence: 10_000 }))).toBe(5_000);
    expect(weightedPence(deal({ stage: "proposal", valuePence: 10_000, probability: 80 }))).toBe(8_000);
    expect(weightedPence(deal({ stage: "proposal", valuePence: 10_000, probability: 0 }))).toBe(0);
  });
  test("won and lost are certain, whatever the probability said", () => {
    expect(dealWeight({ stage: "won", probability: 20 })).toBe(1);
    expect(dealWeight({ stage: "lost", probability: 90 })).toBe(0);
  });
  test("a deal with no value is worth nothing", () => {
    expect(weightedPence(deal({ stage: "negotiation" }))).toBe(0);
  });
});

describe("totals", () => {
  test("currencies are kept apart, pounds first", () => {
    const totals = addUp([
      { currency: "EUR", pence: 300_000 },
      { currency: "GBP", pence: 1_000_000 },
      { currency: "GBP", pence: 250_050 },
      { currency: "USD", pence: 0 },
    ]);
    expect(formatTotals(totals)).toBe("£12,500.50 + €3,000");
    expect(formatTotals([])).toBe("£0");
  });
});

describe("dealHealth", () => {
  const quiet = (iso: string) => deal({ stage: "proposal", lastTouchAt: at(iso), nextStep: "Call" });
  test("goes cold on the day the limit is reached", () => {
    expect(dealHealth(quiet("2027-01-18T23:00:00Z"), NOW, 14).cold).toBe(false);
    expect(dealHealth(quiet("2027-01-17T23:00:00Z"), NOW, 14)).toMatchObject({ cold: true, quietDays: 14 });
  });
  test("counts calendar days when the clocks change", () => {
    // 28 March 2027 has 23 hours.
    const health = dealHealth(quiet("2027-03-27T23:30:00Z"), at("2027-03-29T08:00:00Z"), 2);
    expect(health).toMatchObject({ quietDays: 2, cold: true });
  });
  test("expected today is not overdue; yesterday is", () => {
    expect(dealHealth(deal({ closeDate: "2027-01-31" }), NOW, 14).overdue).toBe(false);
    expect(dealHealth(deal({ closeDate: "2027-01-30" }), NOW, 14).overdue).toBe(true);
  });
  test("a closed deal needs nothing", () => {
    const old = at("2020-01-01T00:00:00Z");
    const won = deal({ stage: "won", closeDate: "2020-01-01", lastTouchAt: old, nextStep: "Call", nextStepDate: "2020-01-01" });
    expect(dealHealth(won, NOW, 14)).toMatchObject({ overdue: false, cold: false, noNextStep: false, stepDue: false });
  });
  test("a next step is due from its day, and blank is no next step", () => {
    expect(dealHealth(deal({ nextStep: "Call", nextStepDate: "2027-01-31" }), NOW, 14).stepDue).toBe(true);
    expect(dealHealth(deal({ nextStep: "Call", nextStepDate: "2027-02-01" }), NOW, 14).stepDue).toBe(false);
    expect(dealHealth(deal({ nextStep: "  ", nextStepDate: "2027-01-01" }), NOW, 14)).toMatchObject({ stepDue: false, noNextStep: true });
  });
});

describe("filters", () => {
  const match = (row: ReturnType<typeof deal>, filters: DealFilters) =>
    matchesDeal(row, filters, { userId: ALEX, now: NOW, staleDays: 14 });

  test("ignores what makes no sense in the address", () => {
    expect(
      parseDealFilters({ owner: "abc", stage: "nope", close: "sometime", type: "x", added: "2027", q: ["a", "b"], company: "1" }),
    ).toEqual({ q: "a" });
  });
  test("survives a round trip through a link", () => {
    const filters: DealFilters = { q: "a & b", owner: ALEX, stage: "open", close: "2027-01-01..", reason: "No decision" };
    const params = Object.fromEntries(new URL(dealsHref(filters), "http://x").searchParams);
    expect(parseDealFilters(params)).toEqual(filters);
  });
  test("reads ranges with either end open", () => {
    expect(parseRange("2027-01-01..2027-01-31")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(parseRange("..2027-01-31")).toEqual({ from: undefined, to: "2027-01-31" });
    expect(parseRange("..")).toBeNull();
    expect(parseRange("2027-01-01")).toBeNull();
    expect(parseRange("a..b")).toBeNull();
  });
  test("owner, stage and company", () => {
    const mine = deal({ ownerId: ALEX, stage: "won" });
    expect(match(mine, { owner: "me" })).toBe(true);
    expect(match(mine, { owner: "none" })).toBe(false);
    expect(match(deal(), { owner: "none", company: "none" })).toBe(true);
    expect(match(mine, { stage: "open" })).toBe(false);
    expect(match(mine, { stage: "closed" })).toBe(true);
  });
  test("searches every word, in any order, with % taken literally", () => {
    const row = deal({ name: "50% up front", organizationName: "Zoë & Co" });
    expect(match(row, { q: "zoë front" })).toBe(true);
    expect(match(row, { q: "%" })).toBe(true);
    expect(match(deal({ name: "Plain" }), { q: "%" })).toBe(false);
  });
  test("close dates on the last day of the month", () => {
    const today = deal({ closeDate: "2027-01-31" });
    const tomorrow = deal({ closeDate: "2027-02-01" });
    expect([today, tomorrow].map((d) => match(d, { close: "this-month" }))).toEqual([true, false]);
    expect([today, tomorrow].map((d) => match(d, { close: "next-month" }))).toEqual([false, true]);
    expect([deal(), today].map((d) => match(d, { close: "none" }))).toEqual([true, false]);
    expect(match(deal(), { close: "this-month" })).toBe(false);
  });
  test("a closed deal with no close date goes by the day it moved", () => {
    const won = deal({ stage: "won", stageChangedAt: at("2027-01-10T12:00:00Z") });
    expect(match(won, { close: "this-month" })).toBe(true);
  });
  test("a reason only ever matches lost deals", () => {
    expect(match(deal({ stage: "lost", lostReason: "Price: too high" }), { reason: "Price" })).toBe(true);
    expect(match(deal({ stage: "lost" }), { reason: "Not recorded" })).toBe(true);
    expect(match(deal(), { reason: "Not recorded" })).toBe(false);
  });
  test("sorting keeps blanks last both ways", () => {
    const rows = [deal({ name: "none" }), deal({ name: "big", valuePence: 200 }), deal({ name: "small", valuePence: 100 })];
    expect(sortDeals(rows, "value", false).map((d) => d.name)).toEqual(["small", "big", "none"]);
    expect(sortDeals(rows, "value", true).map((d) => d.name)).toEqual(["big", "small", "none"]);
  });
});

describe("the board", () => {
  const options = { now: NOW, staleDays: 14, limit: 50 };
  const column = (columns: ReturnType<typeof boardColumns>, stage: string) => columns.find((c) => c.stage === stage)!;

  test("counts and totals cover every deal, not only the cards", () => {
    const rows = Array.from({ length: 1000 }, () => deal({ stage: "qualified", valuePence: 1_001 }));
    const qualified = column(boardColumns(rows, options), "qualified");
    expect(qualified.deals).toHaveLength(50);
    expect(qualified.count).toBe(1000);
    expect(qualified.value).toEqual([{ currency: "GBP", pence: 1_001_000 }]);
    expect(qualified.weighted).toEqual([{ currency: "GBP", pence: 250_000 }]);
  });

  test("a moved card changes both columns and keeps currencies apart", () => {
    const euro = deal({ stage: "lead", valuePence: 10_000, currency: "EUR" });
    const board = boardColumns([euro, deal({ stage: "won", valuePence: 5_000 })], options);
    const after = moveCard(board, { id: euro.id, to: "won", closeDate: "2027-01-31" });
    expect(column(after, "lead")).toMatchObject({ count: 0, value: [], deals: [] });
    expect(column(after, "won").count).toBe(2);
    expect(formatTotals(column(after, "won").value)).toBe("£50 + €100");
  });

  test("a bare deal moves without trouble, and a missing one changes nothing", () => {
    const bare = deal();
    const board = boardColumns([bare], options);
    expect(column(moveCard(board, { id: bare.id, to: "proposal", closeDate: null }), "proposal").count).toBe(1);
    expect(moveCard(board, { id: "gone", to: "won", closeDate: null })).toBe(board);
    expect(moveCard(board, { id: bare.id, to: "lead", closeDate: null })).toBe(board);
  });
});
