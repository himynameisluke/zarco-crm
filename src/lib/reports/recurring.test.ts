import { describe, expect, it } from "vitest";

import {
  agreementsOf,
  quarterStart,
  summarise,
  type Overlap,
  type RecurringContract,
  type RecurringLicence,
} from "./recurring-figures";

const TODAY = "2027-01-10";

const contract = (over: Partial<RecurringContract> = {}): RecurringContract => ({
  id: "c1",
  name: "Support retainer",
  organizationId: "acme",
  valuePence: 100_000,
  currency: "GBP",
  billingPeriod: "monthly",
  startDate: "2026-06-01",
  endDate: "2027-06-01",
  autoRenew: false,
  ...over,
});
const licence = (over: Partial<RecurringLicence> = {}): RecurringLicence => ({
  id: "l1",
  accountId: "a1",
  accountName: "Acme",
  organizationId: "acme",
  suspended: false,
  plan: "Orla Growth 250",
  status: "active",
  interval: "annual",
  pricePence: 1_800_000,
  periodStart: "2026-06-01T00:00:00Z",
  periodEnd: "2027-06-01T00:00:00Z",
  ...over,
});
const figures = (
  contracts: RecurringContract[],
  licences: RecurringLicence[] = [],
  overlap: Overlap = {},
  history: Partial<Parameters<typeof summarise>[1]> = {},
) => {
  const agreements = agreementsOf({ contracts, licences, overlap, today: TODAY });
  return { agreements, ...summarise(agreements, { today: TODAY, noticeDays: 90, changed: [], renewedInPlace: [], ...history }) };
};
const standings = (f: ReturnType<typeof figures>) => f.agreements.map((a) => a.standing);

describe("recurring revenue", () => {
  it("is nothing when there is nothing", () => {
    expect(figures([])).toMatchObject({ mrrPence: 0, arrPence: 0, activeCount: 0, endingSoon: 0, otherCurrencies: [] });
  });

  it("puts every billing period on a yearly footing, and leaves one-off work out", () => {
    const f = figures([
      contract({ id: "m" }),
      contract({ id: "q", billingPeriod: "quarterly", valuePence: 30_000 }),
      contract({ id: "y", billingPeriod: "annual", valuePence: 100_001 }),
      contract({ id: "once", billingPeriod: "one_off", valuePence: 2_500_000 }),
      contract({ id: "unpriced", valuePence: null }),
    ]);
    expect(f.arrPence).toBe(1_200_000 + 120_000 + 100_001);
    expect(f.mrrPence).toBe(Math.round(f.arrPence / 12));
    expect(f.activeCount).toBe(4);
  });

  it("stops counting a contract once it has ended, unless it renews by itself", () => {
    const f = figures([
      contract({ id: "ended", endDate: "2027-01-09" }),
      contract({ id: "last-day", endDate: TODAY }),
      contract({ id: "rolls", endDate: "2026-10-01", autoRenew: true }),
      contract({ id: "future", startDate: "2027-02-01" }),
    ]);
    expect(f.arrPence).toBe(2 * 1_200_000);
    expect(standings(f)).toEqual(["counted", "ended", "counted", "not-started"]);
  });

  it("does not add pounds to dollars", () => {
    const f = figures([contract(), contract({ id: "usd", currency: "USD" })]);
    expect(f.arrPence).toBe(1_200_000);
    expect(f.otherCurrencies).toEqual([{ currency: "USD", arrPence: 1_200_000 }]);
  });
});

describe("contracts and licences together", () => {
  const yearly = contract({ billingPeriod: "annual", valuePence: 1_800_000 });

  it("counts the same yearly amount for the same company once", () => {
    const f = figures([yearly], [licence()]);
    expect(f).toMatchObject({ arrPence: 1_800_000, activeCount: 1 });
    expect(standings(f)).toEqual(["in-licence"]);
    expect(figures([contract({ valuePence: 150_000 })], [licence()]).arrPence).toBe(1_800_000);
  });

  it("recognises a contract named after the plan, at the licence's price", () => {
    expect(figures([contract({ name: "Acme Orla Growth 250", billingPeriod: "annual", valuePence: 1_500_000 })], [licence()]).arrPence).toBe(1_800_000);
  });

  it("adds different work for the same company, and the same price at another one", () => {
    expect(figures([contract()], [licence()]).arrPence).toBe(3_000_000);
    expect(figures([{ ...yearly, organizationId: "other" }], [licence()]).arrPence).toBe(3_600_000);
    expect(figures([{ ...yearly, organizationId: null }], [licence({ organizationId: null })]).arrPence).toBe(3_600_000);
  });

  it("sets one licence against one contract, not two", () => {
    const f = figures([yearly, { ...yearly, id: "c2" }], [licence()]);
    expect(f.arrPence).toBe(3_600_000);
    expect(f.activeCount).toBe(2);
  });

  it("does what a person said, either way", () => {
    expect(figures([yearly], [licence()], { c1: "separate" }).arrPence).toBe(3_600_000);
    const f = figures([contract()], [licence()], { c1: "same" });
    expect(f.arrPence).toBe(1_800_000);
    expect(f.agreements[0]).toMatchObject({ pairedByHand: true });
  });

  it("leaves out trials, cancelled licences and suspended customers", () => {
    const f = figures([], [
      licence({ id: "a", status: "trialing" }),
      licence({ id: "b", status: "canceled" }),
      licence({ id: "c", pricePence: 0 }),
      licence({ id: "d", status: "past_due", suspended: true }),
    ]);
    expect(f).toMatchObject({ arrPence: 0, activeCount: 0, suspendedArrPence: 1_800_000 });
    expect(figures([yearly], [licence({ suspended: true })])).toMatchObject({ arrPence: 0, suspendedArrPence: 1_800_000 });
  });

  it("counts an ended contract through the licence that is still running", () => {
    expect(figures([{ ...yearly, endDate: "2027-01-01" }], [licence()]).arrPence).toBe(1_800_000);
  });
});

describe("ending soon", () => {
  it("counts what ends within the notice period, once, and not monthly licences", () => {
    const f = figures(
      [contract({ id: "soon", endDate: "2027-04-10" }), contract({ id: "later", endDate: "2027-04-11" }), contract({ id: "ended", endDate: "2027-01-01" })],
      [
        licence({ id: "y", organizationId: "x", periodEnd: "2027-02-01T00:00:00Z" }),
        licence({ id: "m", organizationId: "y", interval: "monthly", periodEnd: "2027-02-01T00:00:00Z" }),
      ],
    );
    expect(f.endingSoon).toBe(2);
    expect(f.endingSoonArrPence).toBe(1_200_000 + 1_800_000);
  });
});

describe("this quarter", () => {
  it("counts each renewed contract once and leaves out one-off work", () => {
    const f = figures([], [], {}, {
      changed: [
        { id: "a", status: "renewed", billingPeriod: "annual" },
        { id: "b", status: "lapsed", billingPeriod: "annual" },
        { id: "c", status: "lapsed", billingPeriod: "one_off" },
      ],
      renewedInPlace: ["a", "d"],
    });
    expect(f).toMatchObject({ renewedThisQuarter: 2, lapsedThisQuarter: 1 });
  });

  it("starts on the first of January, April, July and October", () => {
    expect(["2027-01-01", "2027-03-31", "2027-04-01", "2027-12-31"].map(quarterStart)).toEqual([
      "2027-01-01", "2027-01-01", "2027-04-01", "2027-10-01",
    ]);
  });
});
