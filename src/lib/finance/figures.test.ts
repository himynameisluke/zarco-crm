import { describe, expect, it } from "vitest";

import { ageOf, balancePence, daysLate, invoiceFigures, missingFrom, statusOn, type FigureInvoice } from "./figures";

const NOW = new Date("2027-01-10T12:00:00Z");
const invoice = (over: Partial<FigureInvoice> = {}): FigureInvoice => ({
  status: "issued",
  currency: "GBP",
  issueDate: "2026-12-15",
  dueDate: "2027-01-14",
  totalPence: 120_000,
  paidPence: 0,
  paidAt: null,
  payments: [],
  ...over,
});
const payment = (amountPence: number, receivedAt: string) => ({ amountPence, receivedAt, method: "bank_transfer", reference: null });

describe("status", () => {
  it("is overdue from the day after it was due", () => {
    expect(statusOn("issued", "2027-01-10", "2027-01-10")).toBe("issued");
    expect(statusOn("issued", "2027-01-09", "2027-01-10")).toBe("overdue");
    expect(statusOn("partially_paid", "2027-01-09", "2027-01-10")).toBe("overdue");
    for (const status of ["draft", "paid", "void"] as const) expect(statusOn(status, "2020-01-01", "2027-01-10")).toBe(status);
    expect(statusOn("overdue", "2027-02-01", "2027-01-10")).toBe("overdue");
  });

  it("only an open invoice has anything left to pay", () => {
    expect(balancePence(invoice({ paidPence: 20_000, status: "partially_paid" }))).toBe(100_000);
    expect(balancePence(invoice({ paidPence: 130_000 }))).toBe(0);
    for (const status of ["draft", "paid", "void"] as const) expect(balancePence(invoice({ status }))).toBe(0);
  });
});

describe("ageing", () => {
  it("has edges in the right places", () => {
    expect(daysLate("2027-01-10", NOW)).toBe(0);
    expect(daysLate("2027-01-09", NOW)).toBe(1);
    const due = { "1-30": ["2027-01-09", "2026-12-11"], "31-60": ["2026-12-10", "2026-11-11"], "61-90": ["2026-11-10", "2026-10-12"], "over-90": ["2026-10-11", "2020-01-01"] };
    for (const [age, dates] of Object.entries(due)) for (const date of dates) expect([date, ageOf(date, NOW)]).toEqual([date, age]);
  });

  it("goes by the UK day, not the UTC one", () => {
    expect(daysLate("2027-07-01", new Date("2027-07-01T23:30:00Z"))).toBe(1);
  });
});

describe("figures", () => {
  it("has nothing to say about no invoices", () => {
    expect(invoiceFigures([], NOW)).toMatchObject({ owed: { pence: 0, count: 0 }, averageDaysToPay: null, otherCurrencies: [] });
  });

  it("splits what is owed by how late it is, and the parts add up", () => {
    const f = invoiceFigures([
      invoice(),
      invoice({ status: "overdue", dueDate: "2027-01-01" }),
      invoice({ status: "overdue", dueDate: "2026-09-01", paidPence: 20_000 }),
      invoice({ status: "overdue", dueDate: "2027-02-01" }),
      invoice({ status: "draft" }),
      invoice({ status: "void" }),
    ], NOW);
    expect(f.owed).toEqual({ pence: 460_000, count: 4 });
    expect(f.overdue).toEqual({ pence: 340_000, count: 3 });
    expect(f.ages["1-30"]).toEqual({ pence: 240_000, count: 2 });
    expect(f.ages["over-90"]).toEqual({ pence: 100_000, count: 1 });
    expect(Object.values(f.ages).reduce((n, a) => n + a.pence, 0)).toBe(f.overdue.pence);
  });

  it("counts money on the day it arrived, part payments included", () => {
    const f = invoiceFigures([
      invoice({ status: "partially_paid", paidPence: 70_000, payments: [payment(30_000, "2026-12-31T23:59:00Z"), payment(40_000, "2027-01-01T00:00:00Z")] }),
      invoice({ status: "paid", paidPence: 120_000, paidAt: new Date("2027-01-05T10:00:00Z") }),
      invoice({ status: "paid", paidPence: 120_000, paidAt: new Date("2026-12-20T10:00:00Z") }),
    ], NOW);
    expect(f.paidThisMonth).toEqual({ pence: 160_000, count: 2 });
  });

  it("averages days to pay over the last year only", () => {
    const paid = (issueDate: string, paidAt: string) => invoice({ status: "paid", paidPence: 120_000, issueDate, paidAt: new Date(paidAt) });
    expect(invoiceFigures([paid("2026-12-01", "2026-12-11T09:00:00Z"), paid("2026-11-01", "2026-12-01T09:00:00Z"), paid("2020-01-01", "2020-12-01T09:00:00Z")], NOW).averageDaysToPay).toBe(20);
  });

  it("keeps other currencies apart", () => {
    const f = invoiceFigures([invoice({ currency: "EUR" }), invoice({ currency: "EUR", status: "overdue" }), invoice({ currency: "USD", status: "paid" })], NOW);
    expect(f.owed.pence).toBe(0);
    expect(f.otherCurrencies).toEqual([{ currency: "EUR", owedPence: 240_000, overduePence: 120_000 }]);
  });
});

describe("what has gone", () => {
  const known = ["a", "b", "c", "d", "e"];
  it("believes that a few have gone", () => {
    expect(missingFrom({ known, returned: ["a", "b", "c"] })).toEqual({ gone: ["d", "e"], held: 0 });
    expect(missingFrom({ known, returned: known })).toEqual({ gone: [], held: 0 });
    expect(missingFrom({ known: ["a", "b"], returned: ["a", "z"] })).toEqual({ gone: ["b"], held: 0 });
  });
  it("does not believe an empty answer, or most of them going at once", () => {
    expect(missingFrom({ known, returned: [] })).toEqual({ gone: [], held: 5 });
    expect(missingFrom({ known: ["a"], returned: [] })).toEqual({ gone: [], held: 1 });
    expect(missingFrom({ known, returned: ["a", "b"] })).toEqual({ gone: [], held: 3 });
    expect(missingFrom({ known, returned: ["a", "b"], incomplete: true })).toEqual({ gone: [], held: 0 });
  });
  it("does when a person says so", () => {
    expect(missingFrom({ known, returned: [], accepted: true })).toEqual({ gone: known, held: 0 });
  });
});
