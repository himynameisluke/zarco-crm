import { describe, expect, it } from "vitest";

import { acceptedInstead, acceptedTotals } from "./accepted";

type Quote = Parameters<typeof acceptedTotals>[0][number];
const quote = (id: string, more: Partial<Quote> = {}): Quote => ({
  id,
  status: "accepted",
  subtotalPence: 400_000,
  currency: "GBP",
  revisionOfId: null,
  ...more,
});
const gbp = (valuePence: number | null) => ({ valuePence, currency: "GBP" });

describe("what was accepted, next to what the deal says", () => {
  it("is not mentioned when nothing was accepted or the deal says the same", () => {
    expect(acceptedInstead(gbp(500_000), [quote("a", { status: "sent" }), quote("b", { status: "declined" })])).toBeNull();
    expect(acceptedInstead(gbp(400_000), [quote("a")])).toBeNull();
  });

  it("is offered when the deal says another amount, another currency or nothing", () => {
    for (const deal of [gbp(500_000), gbp(null), { valuePence: 400_000, currency: "EUR" }]) {
      expect(acceptedInstead(deal, [quote("a")])?.use).toEqual({ pence: 400_000, currency: "GBP" });
    }
  });

  it("adds up several accepted quotes, but not one that an accepted revision replaced", () => {
    expect(acceptedTotals([quote("a"), quote("b", { subtotalPence: 50_000 })])).toEqual([{ currency: "GBP", pence: 450_000 }]);
    expect(acceptedTotals([quote("a"), quote("b", { subtotalPence: 50_000, revisionOfId: "a" })])).toEqual([
      { currency: "GBP", pence: 50_000 },
    ]);
  });

  it("cannot be one value when the quotes are in two currencies", () => {
    const both = acceptedInstead(gbp(400_000), [quote("a"), quote("b", { currency: "EUR" })]);
    expect(both).toEqual({ use: null, totals: [{ currency: "GBP", pence: 400_000 }, { currency: "EUR", pence: 400_000 }] });
  });
});
