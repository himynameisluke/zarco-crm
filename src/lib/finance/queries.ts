import "server-only";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";

import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { invoices, licenceAccounts, organizations } from "@/lib/db/schema";
import { addDays } from "@/lib/renewals/dates";

import { AGES, invoiceFigures, type InvoiceFigures } from "./figures";

export type Invoice = typeof invoices.$inferSelect;
export type InvoiceRow = Invoice & { companyName: string | null };

export const INVOICE_VIEWS = [
  { id: "all", label: "All" },
  { id: "owed", label: "Owed" },
  { id: "overdue", label: "Overdue" },
  { id: "paid", label: "Paid" },
  { id: "draft", label: "Draft" },
  { id: "void", label: "Void" },
] as const;
export type InvoiceView = (typeof INVOICE_VIEWS)[number]["id"];

export type InvoiceFilters = { view: InvoiceView; q?: string; age?: string; companyId?: string; sort?: string; dir?: string };

const balance = sql`case when ${invoices.status} in ('issued', 'partially_paid', 'overdue')
  then greatest(0, ${invoices.totalPence} - ${invoices.paidPence}) else 0 end`;

const SORTS = {
  number: invoices.number,
  customer: sql`lower(${invoices.customerName})`,
  issued: invoices.issueDate,
  due: invoices.dueDate,
  total: invoices.totalPence,
  owed: balance,
} as const;
export type InvoiceSort = keyof typeof SORTS;
export const isInvoiceSort = (value: string | undefined): value is InvoiceSort => value !== undefined && value in SORTS;

function whereInvoices(workspaceId: string, f: InvoiceFilters): SQL | undefined {
  const views: Record<InvoiceView, SQL | undefined> = {
    all: undefined,
    owed: inArray(invoices.status, ["issued", "partially_paid", "overdue"]),
    overdue: eq(invoices.status, "overdue"),
    paid: eq(invoices.status, "paid"),
    draft: eq(invoices.status, "draft"),
    void: eq(invoices.status, "void"),
  };
  const age = AGES.find((a) => a.value === f.age);
  const today = businessDateString();
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  return and(
    eq(invoices.workspaceId, workspaceId),
    views[f.view],
    age
      ? and(
          eq(invoices.status, "overdue"),
          // The first band takes anything marked overdue before its due date, as ageOf() does.
          age.from === 1 ? undefined : lte(invoices.dueDate, addDays(today, -age.from)),
          age.to === Infinity ? undefined : gte(invoices.dueDate, addDays(today, -age.to)),
        )
      : undefined,
    f.companyId ? eq(invoices.organizationId, f.companyId) : undefined,
    like
      ? or(
          ilike(invoices.number, like),
          ilike(invoices.customerName, like),
          ilike(invoices.poNumber, like),
          ilike(organizations.name, like),
        )
      : undefined,
  );
}

const withCompany = (workspaceId: string) =>
  and(eq(organizations.id, invoices.organizationId), eq(organizations.workspaceId, workspaceId));

export async function listInvoices(
  workspaceId: string,
  filters: InvoiceFilters,
  paging: { limit: number; offset: number },
): Promise<{ rows: InvoiceRow[]; total: number }> {
  const where = whereInvoices(workspaceId, filters);
  const column = isInvoiceSort(filters.sort) ? SORTS[filters.sort] : null;
  // Without a choice: what is owed by when it was due, and everything else by the newest.
  const waiting = filters.view === "owed" || filters.view === "overdue";
  const order = column
    ? filters.dir === "desc"
      ? desc(column)
      : asc(column)
    : waiting
      ? asc(invoices.dueDate)
      : desc(invoices.issueDate);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ invoice: invoices, companyName: organizations.name })
      .from(invoices)
      .leftJoin(organizations, withCompany(workspaceId))
      .where(where)
      .orderBy(order, desc(invoices.number), desc(invoices.id))
      .limit(paging.limit)
      .offset(paging.offset),
    db.select({ total: count() }).from(invoices).leftJoin(organizations, withCompany(workspaceId)).where(where),
  ]);
  return { rows: rows.map((r) => ({ ...r.invoice, companyName: r.companyName })), total };
}

/** What is owed, how late it is and how quickly people pay, for everyone or for one company. */
export async function getInvoiceFigures(workspaceId: string, companyId?: string): Promise<InvoiceFigures> {
  const yearAgo = new Date(Date.now() - 400 * 86_400_000);
  const rows = await db
    .select({
      status: invoices.status,
      currency: invoices.currency,
      issueDate: invoices.issueDate,
      dueDate: invoices.dueDate,
      totalPence: invoices.totalPence,
      paidPence: invoices.paidPence,
      paidAt: invoices.paidAt,
      payments: invoices.payments,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        companyId ? eq(invoices.organizationId, companyId) : undefined,
        or(
          inArray(invoices.status, ["issued", "partially_paid", "overdue"]),
          and(eq(invoices.status, "paid"), isNotNull(invoices.paidAt), gte(invoices.paidAt, yearAgo)),
        ),
      ),
    );
  return invoiceFigures(rows);
}

/** One invoice with the company and account it belongs to, or null. */
export async function getInvoice(workspaceId: string, id: string) {
  const [row] = await db
    .select({
      invoice: invoices,
      company: { id: organizations.id, name: organizations.name },
      account: { id: licenceAccounts.id, name: licenceAccounts.name },
    })
    .from(invoices)
    .leftJoin(organizations, withCompany(workspaceId))
    .leftJoin(licenceAccounts, eq(licenceAccounts.id, invoices.licenceAccountId))
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, id)))
    .limit(1);
  if (!row) return null;
  const [newest] = await db
    .select({ at: sql<string>`max(${invoices.syncedAt})` })
    .from(invoices)
    .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.source, row.invoice.source)));
  return {
    ...row,
    /** False once the system it came from has stopped returning it. */
    stillThere: row.invoice.syncedAt.getTime() >= new Date(newest.at).getTime() - 1,
  };
}
