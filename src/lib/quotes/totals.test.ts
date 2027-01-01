import { describe, expect, it } from "vitest";

import { formatQuantity, lineTotalPence, quoteTotals, ratePercent, taxPence, vatLabel } from "./totals";

describe("lineTotalPence", () => {
  it("rounds half a penny up", () => {
    expect(lineTotalPence({ quantity: 1.5, unitPricePence: 35 })).toBe(53);
    expect(lineTotalPence({ quantity: "0.50", unitPricePence: 1 })).toBe(1);
    expect(lineTotalPence({ quantity: 0.49, unitPricePence: 1 })).toBe(0);
  });

  it("is exact where floating point is not", () => {
    // 1.15 * 100 is 114.99999999999999 and 1.005 * 100 is 100.49999999999999.
    expect(lineTotalPence({ quantity: 1.15, unitPricePence: 10 })).toBe(12);
    expect(lineTotalPence({ quantity: "8.35", unitPricePence: 30 })).toBe(251);
    for (let hundredths = 0; hundredths <= 2000; hundredths++) {
      for (const price of [1, 35, 99, 333, 12_345]) {
        const exact = Math.floor((hundredths * price + 50) / 100);
        expect(lineTotalPence({ quantity: (hundredths / 100).toFixed(2), unitPricePence: price })).toBe(exact);
      }
    }
  });

  it("copes with nothing and with a great deal", () => {
    expect(lineTotalPence({ quantity: 0, unitPricePence: 500 })).toBe(0);
    expect(lineTotalPence({ quantity: "99999.99", unitPricePence: 1_000_000_001 })).toBe(99_999_990_100_000);
  });
});

describe("quoteTotals", () => {
  it("adds up rounded lines and rounds VAT once", () => {
    const lines = [
      { quantity: 2.5, unitPricePence: 333 },
      { quantity: 3, unitPricePence: 10_000 },
    ];
    expect(quoteTotals(lines, 0.2)).toEqual({ subtotalPence: 30_833, taxPence: 6_167, totalPence: 37_000 });
  });

  it("always has a subtotal and VAT that make the total", () => {
    for (let pence = 1; pence < 500; pence++) {
      const t = quoteTotals([{ quantity: 1, unitPricePence: pence }], "0.0700");
      expect(t.subtotalPence + t.taxPence).toBe(t.totalPence);
    }
  });

  it("leaves the subtotal alone when there is no VAT", () => {
    expect(quoteTotals([{ quantity: 1, unitPricePence: 999 }], 0)).toEqual({
      subtotalPence: 999,
      taxPence: 0,
      totalPence: 999,
    });
    expect(quoteTotals([], 0.2)).toEqual({ subtotalPence: 0, taxPence: 0, totalPence: 0 });
  });

  it("adds sixty lines of a penny", () => {
    const lines = Array.from({ length: 60 }, () => ({ quantity: "1.00", unitPricePence: 1 }));
    expect(quoteTotals(lines, 0.2)).toEqual({ subtotalPence: 60, taxPence: 12, totalPence: 72 });
  });
});

describe("rates and quantities as people read them", () => {
  it("has no stray decimals", () => {
    expect(ratePercent(0.07)).toBe(7);
    expect(ratePercent("0.1750")).toBe(17.5);
    expect(taxPence(100, 0.175)).toBe(18);
    expect(vatLabel("0.2000")).toBe("VAT at 20%");
    expect(vatLabel("0.0000")).toBe("No VAT");
    expect(formatQuantity("3.00")).toBe("3");
    expect(formatQuantity("1.50")).toBe("1.5");
    expect(formatQuantity("12000.25")).toBe("12,000.25");
  });
});
