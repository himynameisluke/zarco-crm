import type { JobEvent } from "@/lib/notifications/events";
import { formatDateShort, formatMoney } from "@/lib/format";

import { balancePence } from "./figures";
import type { InvoiceStatus } from "./source";

export type InvoiceForEvent = {
  id: string;
  number: string;
  customerName: string;
  organizationId: string | null;
  ownerId: string | null;
  status: InvoiceStatus;
  currency: string;
  dueDate: string;
  totalPence: number;
  paidPence: number;
  paidAt: Date | null;
};

/** What the CRM knew about an invoice before this sync. */
export type Before = { status: InvoiceStatus } | null;

/**
 * What to tell people about one invoice. `since` is when this source was last
 * read, or null the first time: then nothing is news, because all of it is.
 */
export function invoiceEvent(invoice: InvoiceForEvent, before: Before, since: Date | null): JobEvent | null {
  if (!since) return null;
  const common = {
    href: `/invoices/${invoice.id}`,
    organizationId: invoice.organizationId,
    ownerId: invoice.ownerId,
    metadata: { invoiceId: invoice.id },
  };
  const owed = balancePence(invoice);

  if (invoice.status === "overdue" && owed > 0 && before?.status !== "overdue") {
    // Not seen before and long overdue: old news that has only now been sent to us.
    if (!before && invoice.dueDate < since.toISOString().slice(0, 10)) return null;
    return {
      ...common,
      // With the due date, so that one given more time is announced again if that runs out too.
      key: `invoice-overdue:${invoice.id}:${invoice.dueDate}`,
      kind: "invoice_overdue",
      title: `Invoice ${invoice.number} is overdue`,
      body: `${invoice.customerName} owes ${formatMoney(owed, invoice.currency)}, due on ${formatDateShort(invoice.dueDate)}.`,
    };
  }
  if (invoice.status === "paid" && before?.status !== "paid") {
    if (!before && (!invoice.paidAt || invoice.paidAt < since)) return null;
    return {
      ...common,
      key: `invoice-paid:${invoice.id}`,
      kind: "invoice_paid",
      title: `Invoice ${invoice.number} has been paid`,
      body: `${invoice.customerName} paid ${formatMoney(invoice.paidPence || invoice.totalPence, invoice.currency)}.`,
    };
  }
  return null;
}
