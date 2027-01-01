import type { InvoicePayment } from "@/lib/db/schema";
import { businessDateString, daysUntil } from "@/lib/dates/business";

import type { InvoiceStatus } from "./source";

// What is owed, how late it is and how quickly people pay. Pure: the pages,
// the company panel and the CSV all work out their figures here.

const OPEN: InvoiceStatus[] = ["issued", "partially_paid", "overdue"];
export const isOpen = (status: InvoiceStatus) => OPEN.includes(status);

/**
 * The status to store. Systems often take a day or more to call an invoice
 * overdue, so go by the date: from the day after it was due.
 */
export function statusOn(status: InvoiceStatus, dueDate: string, today: string): InvoiceStatus {
  return isOpen(status) && dueDate < today ? "overdue" : status;
}

type Amounts = { status: InvoiceStatus; totalPence: number; paidPence: number };

/** What is still to pay. Nothing on a draft, a void invoice or a paid one. */
export const balancePence = (i: Amounts) => (isOpen(i.status) ? Math.max(0, i.totalPence - i.paidPence) : 0);

/** Whole days past the due date. Zero if it is not due yet. */
export const daysLate = (dueDate: string, now: Date = new Date()) => Math.max(0, -daysUntil(dueDate, now));

export const AGES = [
  { value: "1-30", label: "1 to 30 days", from: 1, to: 30 },
  { value: "31-60", label: "31 to 60 days", from: 31, to: 60 },
  { value: "61-90", label: "61 to 90 days", from: 61, to: 90 },
  { value: "over-90", label: "Over 90 days", from: 91, to: Infinity },
] as const;
export type Age = (typeof AGES)[number]["value"];

/**
 * How late an overdue invoice is. One that was marked overdue before its due
 * date goes in the first band, so that the bands always add up to the total.
 */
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

type Total = { pence: number; count: number };
export type InvoiceFigures = {
  owed: Total;
  overdue: Total;
  ages: Record<Age, Total>;
  paidThisMonth: Total;
  /** From issue to being paid in full, over the last 12 months. Null when nothing was. */
  averageDaysToPay: number | null;
  otherCurrencies: { currency: string; owedPence: number; overduePence: number }[];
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

/** Sterling only. Other currencies are listed beside it, never converted or added in. */
export function invoiceFigures(all: FigureInvoice[], now: Date = new Date()): InvoiceFigures {
  const today = businessDateString(now);
  const month = `${today.slice(0, 7)}-01`;
  const yearAgo = businessDateString(new Date(now.getTime() - 365 * 86_400_000));
  const none = (): Total => ({ pence: 0, count: 0 });
  const add = (total: Total, pence: number) => {
    total.pence += pence;
    total.count += 1;
  };

  const figures: InvoiceFigures = {
    owed: none(),
    overdue: none(),
    ages: { "1-30": none(), "31-60": none(), "61-90": none(), "over-90": none() },
    paidThisMonth: none(),
    averageDaysToPay: null,
    otherCurrencies: [],
  };
  const others = new Map<string, { owedPence: number; overduePence: number }>();
  const daysToPay: number[] = [];

  for (const invoice of all) {
    const balance = balancePence(invoice);
    if (invoice.currency !== "GBP") {
      if (balance === 0) continue;
      const other = others.get(invoice.currency) ?? { owedPence: 0, overduePence: 0 };
      other.owedPence += balance;
      if (invoice.status === "overdue") other.overduePence += balance;
      others.set(invoice.currency, other);
      continue;
    }
    if (balance > 0) add(figures.owed, balance);
    if (balance > 0 && invoice.status === "overdue") {
      add(figures.overdue, balance);
      add(figures.ages[ageOf(invoice.dueDate, now)], balance);
    }
    const received = receivedSince(invoice, month, today);
    if (received > 0) add(figures.paidThisMonth, received);
    if (invoice.status === "paid" && invoice.paidAt && invoice.totalPence > 0) {
      const paidOn = businessDateString(invoice.paidAt);
      if (paidOn >= yearAgo) {
        daysToPay.push(Math.max(0, (Date.parse(paidOn) - Date.parse(invoice.issueDate)) / 86_400_000));
      }
    }
  }
  if (daysToPay.length) {
    figures.averageDaysToPay = Math.round(daysToPay.reduce((a, b) => a + b, 0) / daysToPay.length);
  }
  figures.otherCurrencies = [...others].map(([currency, o]) => ({ currency, ...o }));
  return figures;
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
