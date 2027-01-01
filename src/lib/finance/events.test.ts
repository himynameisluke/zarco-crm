import { describe, expect, it } from "vitest";

import { invoiceEvent, type InvoiceForEvent } from "./events";

const SINCE = new Date("2027-01-10T09:00:00Z");
const invoice = (over: Partial<InvoiceForEvent> = {}): InvoiceForEvent => ({
  id: "i1",
  number: "ZRC-1",
  customerName: `O'Brien & "Sons" <Ltd>`,
  organizationId: "acme",
  ownerId: null,
  status: "overdue",
  currency: "GBP",
  dueDate: "2027-01-10",
  totalPence: 120_000,
  paidPence: 20_000,
  paidAt: null,
  ...over,
});

describe("what people are told about an invoice", () => {
  it("is when it becomes overdue, with what is left to pay", () => {
    const event = invoiceEvent(invoice(), { status: "issued" }, SINCE);
    expect(event).toMatchObject({ key: "invoice-overdue:i1:2027-01-10", kind: "invoice_overdue" });
    expect(event?.body).toBe(`O'Brien & "Sons" <Ltd> owes £1,000, due on 10 Jan 2027.`);
  });

  it("is when it is paid", () => {
    const paid = invoice({ status: "paid", paidPence: 120_000, paidAt: new Date("2027-01-10T10:00:00Z") });
    expect(invoiceEvent(paid, { status: "overdue" }, SINCE)).toMatchObject({ key: "invoice-paid:i1", kind: "invoice_paid" });
    expect(invoiceEvent(paid, { status: "paid" }, SINCE)).toBeNull();
    expect(invoiceEvent(paid, null, SINCE)?.kind).toBe("invoice_paid");
  });

  it("is nothing on the first sync, or when nothing changed", () => {
    expect(invoiceEvent(invoice(), null, null)).toBeNull();
    expect(invoiceEvent(invoice(), { status: "overdue" }, SINCE)).toBeNull();
    expect(invoiceEvent(invoice({ status: "issued" }), null, SINCE)).toBeNull();
    expect(invoiceEvent(invoice({ paidPence: 120_000 }), { status: "issued" }, SINCE)).toBeNull();
  });

  it("is not old news about an invoice only just sent to us", () => {
    expect(invoiceEvent(invoice({ dueDate: "2026-11-01" }), null, SINCE)).toBeNull();
    expect(invoiceEvent(invoice({ status: "paid", paidAt: new Date("2026-11-01") }), null, SINCE)).toBeNull();
    expect(invoiceEvent(invoice(), null, SINCE)?.kind).toBe("invoice_overdue");
  });
});
