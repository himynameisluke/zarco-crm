import type { InvoicePayment } from "@/lib/db/schema";
import { businessDateString, daysUntil } from "@/lib/dates/business";
import { addUp, type Totals } from "@/lib/deals/totals";

import type { InvoiceStatus } from "./source";

// What is owed, how late it is and how quickly people pay. Pure: the pages,
// the company panel and the CSV all work out their figures here.

const OPEN: InvoiceStatus[] = ["issued", "partially_paid", "overdue"];
export const isOpen = (status: InvoiceStatus) => OPEN.includes(status);

type Amounts = { status: InvoiceStatus; totalPence: number; paidPence: number };

/** What is still to pay. Nothing on a draft, a void invoice or a paid one. */
export const balancePence = (i: Amounts) => (isOpen(i.status) ? Math.max(0, i.totalPence - i.paidPence) : 0);

/**
 * The one rule for what is overdue: there is something left to pay, and the day
 * it was due is over in the UK. Other systems have rules of their own, or take
 * a day or more to notice, so what they call it does not count. overdue.ts has
 * the same rule in SQL.
 */
export const isOverdue = (i: Amounts & { dueDate: string }, today: string) => balancePence(i) > 0 && i.dueDate < today;

/** The status to store and to show. */
export function shownStatus(i: Amounts & { dueDate: string }, today = businessDateString()): InvoiceStatus {
  if (isOverdue(i, today)) return "overdue";
  if (i.status !== "overdue") return i.status;
  return i.paidPence > 0 ? "partially_paid" : "issued";
}

/** An invoice as it stands today, for any list that is about to be shown. */
export const asShown = <T extends Amounts & { dueDate: string }>(invoice: T): T => ({
  ...invoice,
  status: shownStatus(invoice),
});

/** Whole days past the due date. Zero if it is not due yet. */
export const daysLate = (dueDate: string, now: Date = new Date()) => Math.max(0, -daysUntil(dueDate, now));

export const AGES = [
  { value: "1-30", label: "1 to 30 days", from: 1, to: 30 },
  { value: "31-60", label: "31 to 60 days", from: 31, to: 60 },
  { value: "61-90", label: "61 to 90 days", from: 61, to: 90 },
  { value: "over-90", label: "Over 90 days", from: 91, to: Infinity },
] as const;
export type Age = (typeof AGES)[number]["value"];

/** How late an overdue invoice is. */
export function ageOf(dueDate: string, now: Date = new Date()): Age {
  const days = Math.max(1, daysLate(dueDate, now));
  return AGES.find((a) => days >= a.from && days <= a.to)!.value;
}

export type FigureInvoice = Amounts & {
  currency: string;
  issueDate: string;
  dueDate: string;
  paidAt: Date | null;
  payments: InvoicePayment[];
};

/** Every currency is in `totals`, apart from the others, and every invoice is in `count`. */
type Total = { totals: Totals; count: number };
export type InvoiceFigures = {
  owed: Total;
  overdue: Total;
  ages: Record<Age, Total>;
  paidThisMonth: Total;
  /** From issue to being paid in full, over the last 12 months. Null when nothing was. */
  averageDaysToPay: number | null;
};

/** Money that came in on or after a date. An invoice marked paid with no payment recorded counts on the day it was paid. */
function receivedSince(invoice: FigureInvoice, since: string, until: string): number {
  if (invoice.status === "void") return 0;
  const within = (at: string | Date) => {
    const day = businessDateString(new Date(at));
    return day >= since && day <= until;
  };
  if (invoice.payments.length > 0) {
    return invoice.payments.filter((p) => within(p.receivedAt)).reduce((sum, p) => sum + p.amountPence, 0);
  }
  return invoice.paidAt && within(invoice.paidAt) ? invoice.paidPence : 0;
}

/** Pounds and euros are never added together, and neither is left out. */
export function invoiceFigures(all: FigureInvoice[], now: Date = new Date()): InvoiceFigures {
  const today = businessDateString(now);
  const month = `${today.slice(0, 7)}-01`;
  const yearAgo = businessDateString(new Date(now.getTime() - 365 * 86_400_000));
  const total = (invoices: FigureInvoice[], amount: (i: FigureInvoice) => number): Total => {
    const counted = invoices.map((i) => ({ currency: i.currency, pence: amount(i) })).filter((a) => a.pence > 0);
    return { totals: addUp(counted), count: counted.length };
  };

  const overdue = all.filter((i) => isOverdue(i, today));
  const ages = Object.fromEntries(
    AGES.map(({ value }) => [value, total(overdue.filter((i) => ageOf(i.dueDate, now) === value), balancePence)]),
  ) as Record<Age, Total>;
  const daysToPay = all.flatMap((i) => {
    if (i.status !== "paid" || !i.paidAt || i.totalPence <= 0) return [];
    const paidOn = businessDateString(i.paidAt);
    return paidOn >= yearAgo ? [Math.max(0, (Date.parse(paidOn) - Date.parse(i.issueDate)) / 86_400_000)] : [];
  });
  return {
    owed: total(all, balancePence),
    overdue: total(overdue, balancePence),
    ages,
    paidThisMonth: total(all, (i) => receivedSince(i, month, today)),
    averageDaysToPay: daysToPay.length ? Math.round(daysToPay.reduce((a, b) => a + b, 0) / daysToPay.length) : null,
  };
}

/**
 * Which records have gone from the other system, given everything it returned.
 *
 * An empty answer, or one that is missing most of what we know, is far more
 * likely to be a fault at the other end than the truth, so those are `held`:
 * left alone until a person says they really have gone.
 */
export function missingFrom(args: {
  known: string[];
  returned: Iterable<string>;
  /** Some records had no readable id, so nothing can be said to be missing. */
  incomplete?: boolean;
  /** A person has said that what is missing has gone. */
  accepted?: boolean;
}): { gone: string[]; held: number } {
  const returned = new Set(args.returned);
  const missing = args.known.filter((id) => !returned.has(id));
  if (missing.length === 0 || args.incomplete) return { gone: [], held: 0 };
  const unbelievable = returned.size === 0 || (args.known.length >= 4 && missing.length > args.known.length / 2);
  return unbelievable && !args.accepted ? { gone: [], held: missing.length } : { gone: missing, held: 0 };
}
