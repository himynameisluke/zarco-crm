import { describe, expect, it } from "vitest";

import { businessDateString } from "@/lib/dates/business";

import { linesProblem, readLines, readPricePence, readQuantity, readQuoteForm, type LineDraft } from "./input";

const line = (over: Partial<LineDraft> = {}): LineDraft => ({
  description: "Setup",
  quantity: "1",
  unitPrice: "100",
  ...over,
});
const read = (...lines: LineDraft[]) => readLines(JSON.stringify(lines));

const form = (over: Record<string, string> = {}) => ({
  organizationId: "5f0b2f0e-6d0e-4c43-8f7c-0a3b2d1c4e5f",
  dealId: "6f0b2f0e-6d0e-4c43-8f7c-0a3b2d1c4e5f",
  contactId: "",
  currency: "GBP",
  vat: "charge",
  vatPercent: "20",
  validUntil: "",
  notes: "",
  terms: "",
  lines: JSON.stringify([line()]),
  ...over,
});

describe("amounts as typed", () => {
  it("reads prices exactly", () => {
    expect(readPricePence("£1,200.50")).toBe(120_050);
    expect(readPricePence("0.01")).toBe(1);
    expect(readPricePence(".5")).toBe(50);
    expect(readPricePence("1.15")).toBe(115);
    expect(readPricePence("10000000")).toBe(1_000_000_000);
  });

  it("refuses what is not a price", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1e3", "10000000.01", "Infinity", "1.2.3", "12,50", "1234,50"]) {
      expect(readPricePence(bad)).toBeNull();
    }
  });

  it("holds quantities to 2 decimals", () => {
    expect(readQuantity("1.5")).toBe(1.5);
    expect(readQuantity("1,000")).toBe(1000);
    expect(readQuantity("0")).toBe(0);
    for (const bad of ["1.555", "", "two", "-1", "100001", "1,5", "12,50"]) expect(readQuantity(bad)).toBeNull();
  });
});

describe("readLines", () => {
  it("reports a priced line with no description instead of dropping it", () => {
    const { errors } = read(line(), line({ description: "  ", unitPrice: "500" }));
    expect(errors).toEqual({ "lines.1.description": "Say what this price is for" });
  });

  it("reports a described line with no price", () => {
    expect(read(line({ unitPrice: "" })).errors).toEqual({ "lines.0.unitPrice": "Enter a price, or 0 if it is free" });
  });

  it("says why 3 decimals are refused", () => {
    expect(read(line({ quantity: "1.555" })).errors).toEqual({ "lines.0.quantity": "At most 2 decimals" });
  });

  it("leaves out lines nobody filled in, and keeps the order of the rest", () => {
    const { lines, errors } = read(
      line({ description: "B" }),
      line({ description: "", unitPrice: "" }),
      line({ description: "A" }),
    );
    expect(errors).toEqual({});
    expect(lines.map((l) => l.description)).toEqual(["B", "A"]);
  });

  it("wants at least one line", () => {
    expect(read().errors).toEqual({ lines: "Add at least one line" });
    expect(read(line({ description: "", unitPrice: "" })).errors).toEqual({ lines: "Add at least one line" });
  });

  it("survives input that is not from the form", () => {
    for (const bad of [undefined, "", "{", "null", '[{"description":1}]', '"x"']) {
      expect(readLines(bad).errors.lines).toBeTruthy();
    }
  });

  it("keeps quotes, angle brackets and other alphabets as typed", () => {
    const description = `<b>"Zażółć"</b> & 李小龙's 'set-up'`;
    expect(read(line({ description })).lines[0].description).toBe(description);
  });
});

describe("linesProblem", () => {
  it("stops a total too big to hold exactly", () => {
    const huge = { description: "x", quantity: 100_000, unitPricePence: 1_000_000_000 };
    expect(linesProblem([huge])).toMatch(/billion/);
    expect(linesProblem([{ ...huge, quantity: 1 }])).toBeNull();
  });
});

describe("readQuoteForm", () => {
  it("reads a good form", () => {
    const result = readQuoteForm(form({ vatPercent: "17.5", notes: " Hello " }));
    expect(result.values).toMatchObject({ taxRate: 0.175, notes: "Hello", terms: null, contactId: null });
  });

  it("reads a VAT rate as it was meant or not at all", () => {
    expect(readQuoteForm(form({ vatPercent: "17.5%" })).values?.taxRate).toBe(0.175);
    for (const vatPercent of ["17,5", "1,7", "100.5"]) {
      expect(readQuoteForm(form({ vatPercent })).errors?.fieldErrors?.vatPercent).toBe("Enter a percentage from 0 to 100, such as 17.5");
    }
  });

  it("charges no VAT when told to, whatever is left in the box", () => {
    expect(readQuoteForm(form({ vat: "none", vatPercent: "abc" })).values?.taxRate).toBe(0);
  });

  it("reports every mistake at once, beside its field", () => {
    const result = readQuoteForm(
      form({ organizationId: "", dealId: "x", vatPercent: "120", validUntil: "2026-02-30", lines: "[]" }),
    );
    expect(Object.keys(result.errors?.fieldErrors ?? {}).sort()).toEqual([
      "dealId",
      "lines",
      "organizationId",
      "validUntil",
      "vatPercent",
    ]);
  });

  it("refuses a last day that has passed, but allows today", () => {
    expect(readQuoteForm(form({ validUntil: "2020-01-01" })).errors?.fieldErrors).toEqual({
      validUntil: "That day has passed",
    });
    expect(readQuoteForm(form({ validUntil: businessDateString() })).errors).toBeUndefined();
  });
});
