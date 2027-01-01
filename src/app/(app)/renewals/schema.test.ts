import { describe, expect, it } from "vitest";

import { contractFormSchema, currencySign, pricePence, yearlyPence } from "./schema";

const typed = { name: "Acme support", valuePence: "1,250.50", billingPeriod: "annual", startDate: "2027-01-01", endDate: "2028-01-01" };

describe("the contract form", () => {
  it("keeps the currency that was chosen", () => {
    expect(contractFormSchema.safeParse({ ...typed, currency: "EUR" }).data).toMatchObject({ valuePence: 125_050, currency: "EUR" });
  });

  it("does not fall back to pounds when the currency is missing", () => {
    expect(contractFormSchema.safeParse(typed).error?.issues[0]).toMatchObject({ path: ["currency"], message: "Choose a currency" });
  });
});

describe("prices", () => {
  it("turns an amount over a year into the price each time", () => {
    expect(pricePence(120_000, "monthly")).toBe(10_000);
    expect(pricePence(100_001, "quarterly")).toBe(25_000);
    expect(pricePence(yearlyPence(33_333, "quarterly"), "quarterly")).toBe(33_333);
  });

  it("labels pounds with their sign and other currencies with their code", () => {
    expect(["GBP", "EUR", "USD"].map(currencySign)).toEqual(["£", "EUR", "USD"]);
  });
});
