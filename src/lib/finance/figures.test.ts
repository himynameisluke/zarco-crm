import { describe, expect, it } from "vitest";

import { addUp } from "@/lib/deals/totals";

import { ageOf, balancePence, daysLate, invoiceFigures, isOverdue, missingFrom, shownStatus, type FigureInvoice } from "./figures";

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
const gbp = (pence: number) => [{ currency: "GBP", pence }];
const payment = (amountPence: number, receivedAt: string) => ({ amountPence, receivedAt, method: "bank_transfer", reference: null });

describe("status", () => {
  const on = (over: Partial<FigureInvoice>) => shownStatus(invoice(over), "2027-01-10");

  it("is overdue from the day after it was due", () => {
    expect(on({ dueDate: "2027-01-10" })).toBe("issued");
    expect(on({ dueDate: "2027-01-09" })).toBe("overdue");
    expect(on({ dueDate: "2027-01-09", status: "partially_paid", paidPence: 5 })).toBe("overdue");
    for (const status of ["draft", "paid", "void"] as const) expect(on({ status, dueDate: "2020-01-01" })).toBe(status);
  });

  it("goes by the date and what is left to pay, whatever the other system calls it", () => {
    expect(on({ status: "overdue", dueDate: "2027-02-01" })).toBe("issued");
    expect(on({ status: "overdue", dueDate: "2027-02-01", paidPence: 20_000 })).toBe("partially_paid");
    expect(on({ status: "partially_paid", dueDate: "2027-01-01", paidPence: 120_000 })).toBe("partially_paid");
    expect(isOverdue(invoice({ status: "overdue", dueDate: "2027-01-01", paidPence: 120_000 }), "2027-01-10")).toBe(false);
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
    expect(invoiceFigures([], NOW)).toMatchObject({ owed: { totals: [], count: 0 }, averageDaysToPay: null });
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
    expect(f.owed).toEqual({ totals: gbp(460_000), count: 4 });
    expect(f.overdue).toEqual({ totals: gbp(220_000), count: 2 });
    expect(f.ages["1-30"]).toEqual({ totals: gbp(120_000), count: 1 });
    expect(f.ages["over-90"]).toEqual({ totals: gbp(100_000), count: 1 });
    expect(addUp(Object.values(f.ages).flatMap((a) => a.totals))).toEqual(f.overdue.totals);
  });

  it("counts money on the day it arrived, part payments included", () => {
    const f = invoiceFigures([
      invoice({ status: "partially_paid", paidPence: 70_000, payments: [payment(30_000, "2026-12-31T23:59:00Z"), payment(40_000, "2027-01-01T00:00:00Z")] }),
      invoice({ status: "paid", paidPence: 120_000, paidAt: new Date("2027-01-05T10:00:00Z") }),
      invoice({ status: "paid", paidPence: 120_000, paidAt: new Date("2026-12-20T10:00:00Z") }),
    ], NOW);
    expect(f.paidThisMonth).toEqual({ totals: gbp(160_000), count: 2 });
  });

  it("averages days to pay over the last year only", () => {
    const paid = (issueDate: string, paidAt: string) => invoice({ status: "paid", paidPence: 120_000, issueDate, paidAt: new Date(paidAt) });
    expect(invoiceFigures([paid("2026-12-01", "2026-12-11T09:00:00Z"), paid("2026-11-01", "2026-12-01T09:00:00Z"), paid("2020-01-01", "2020-12-01T09:00:00Z")], NOW).averageDaysToPay).toBe(20);
  });

  it("keeps other currencies apart, and never leaves them out", () => {
    const late = { dueDate: "2027-01-01" };
    const f = invoiceFigures([invoice({ currency: "EUR" }), invoice({ currency: "EUR", ...late }), invoice(late), invoice({ currency: "USD", status: "paid" })], NOW);
    expect(f.owed).toEqual({ totals: [...gbp(120_000), { currency: "EUR", pence: 240_000 }], count: 3 });
    expect(f.overdue).toEqual({ totals: [...gbp(120_000), { currency: "EUR", pence: 120_000 }], count: 2 });
    expect(f.ages["1-30"]).toEqual(f.overdue);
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
