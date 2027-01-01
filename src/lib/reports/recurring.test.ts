import { describe, expect, it } from "vitest";

import {
  agreementsOf,
  endsSoon,
  quarterStart,
  summarise,
  withRunningTerms,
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
    expect(figures([])).toMatchObject({ mrrPence: 0, arrPence: 0, activeCount: 0, endingSoon: 0, arr: [], mrr: [], endingSoonArr: [] });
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
    expect(f.arr).toEqual([{ currency: "GBP", pence: 1_200_000 }, { currency: "USD", pence: 1_200_000 }]);
    expect(f.mrr).toEqual([{ currency: "GBP", pence: 100_000 }, { currency: "USD", pence: 100_000 }]);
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
    expect(f.endingSoonArr).toEqual([{ currency: "GBP", pence: 1_200_000 + 1_800_000 }]);
  });

  it("leaves out what renews itself and one-off work, and nothing else", () => {
    const soon = { endDate: "2027-02-01" };
    const f = figures(
      [contract({ ...soon, id: "rolls", autoRenew: true }), contract({ ...soon, id: "once", billingPeriod: "one_off" }), contract({ ...soon, id: "future", startDate: "2027-01-20" })],
      [licence({ organizationId: "x", suspended: true, periodEnd: "2027-02-01T00:00:00Z" })],
    );
    expect(f.agreements.filter((a) => endsSoon(a, TODAY, 90)).map((a) => a.endsOn)).toEqual(["2027-02-01", "2027-02-01"]);
    // Neither the contract that has not started nor the suspended licence adds to the total yet.
    expect(f).toMatchObject({ endingSoon: 2, endingSoonArr: [] });
  });

  it("gives the value of every agreement it counts, in whatever currency", () => {
    const soon = { endDate: "2027-02-01", billingPeriod: "annual" as const };
    const f = figures([contract({ ...soon, id: "gbp" }), contract({ ...soon, id: "eur", currency: "EUR" })]);
    expect(f.endingSoon).toBe(2);
    expect(f.endingSoonArr).toEqual([{ currency: "GBP", pence: 100_000 }, { currency: "EUR", pence: 100_000 }]);
  });
});

describe("a contract renewed before it ran out", () => {
  const old = { startDate: "2026-03-01", endDate: "2027-02-28", valuePence: 100_000, currency: "GBP", billingPeriod: "annual" as const };
  const renewed = contract({ ...old, startDate: "2027-03-01", endDate: "2028-02-28", valuePence: 120_000 });
  const on = (today: string, contracts: RecurringContract[], from: Partial<Parameters<typeof withRunningTerms>[1]>, licences: RecurringLicence[] = []) => {
    const withTerms = withRunningTerms(contracts, { history: [], replaced: [], today, ...from });
    const agreements = agreementsOf({ contracts: withTerms, licences, overlap: {}, today });
    return { agreements, ...summarise(agreements, { today, noticeDays: 90, changed: [], renewedInPlace: [] }) };
  };
  const history = [{ contractId: "c1", term: old }];

  it("counts at the old price until the day the new term starts, and at the new one from then", () => {
    const arr = ["2027-01-10", "2027-02-28", "2027-03-01"].map((day) => on(day, [renewed], { history }).arrPence);
    expect(arr).toEqual([100_000, 100_000, 120_000]);
    expect(on("2027-01-10", [renewed], { history })).toMatchObject({ activeCount: 1, endingSoon: 0 });
  });

  it("does not count before it starts when nothing was running", () => {
    const over = { ...old, startDate: "2025-01-01", endDate: "2025-12-31" };
    expect(on(TODAY, [renewed], { history: [{ contractId: "c1", term: over }] })).toMatchObject({ arrPence: 0, activeCount: 0 });
    expect(on(TODAY, [renewed], { history: [{ contractId: "another", term: old }] }).arrPence).toBe(0);
  });

  it("finds the term in force after being renewed twice", () => {
    const twice = { ...renewed, startDate: "2028-03-01", endDate: "2029-02-28" };
    const terms = [{ contractId: "c1", term: renewed }, { contractId: "c1", term: old }];
    expect(on(TODAY, [twice], { history: terms }).arrPence).toBe(100_000);
  });

  it("counts the contract that a new one replaced, once, for the same company", () => {
    const replaced = [contract({ ...old, id: "old" })];
    expect(on(TODAY, [renewed], { replaced }).arrPence).toBe(100_000);
    expect(on(TODAY, [renewed, { ...renewed, id: "c2" }], { replaced }).arrPence).toBe(100_000);
    expect(on(TODAY, [{ ...renewed, organizationId: "other" }], { replaced }).arrPence).toBe(0);
  });

  it("is still the same money as its licence, whichever price the portal has", () => {
    for (const pricePence of [100_000, 120_000]) {
      const f = on(TODAY, [renewed], { history }, [licence({ pricePence })]);
      expect(f).toMatchObject({ arrPence: pricePence, activeCount: 1 });
    }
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
