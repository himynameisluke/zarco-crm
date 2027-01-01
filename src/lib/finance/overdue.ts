import "server-only";
import { and, gt, inArray, lt, sql } from "drizzle-orm";

import { businessDateString } from "@/lib/dates/business";
import { invoices } from "@/lib/db/schema";

import type { InvoiceStatus } from "./source";

// The same rules as isOwed(), isOverdue() and shownStatus() in figures.ts, in
// SQL. Home, the sidebar, the licences, search and the assistant's tools count
// with these, so that they all mean the same invoices.

/** There is something left to pay on it. */
export const owedInSql = and(
  inArray(invoices.status, ["issued", "partially_paid", "overdue"]),
  gt(invoices.totalPence, invoices.paidPence),
)!;

/** That, and the day it was due is over in the UK. */
export const overdueInSql = (today = businessDateString()) => and(owedInSql, lt(invoices.dueDate, today))!;

/** The status to show. The stored one is only as fresh as the last sync, and the portal has its own idea of overdue. */
export const statusInSql = (today = businessDateString()) => sql<InvoiceStatus>`case
  when ${overdueInSql(today)} then 'overdue'
  when ${invoices.status} <> 'overdue' then ${invoices.status}
  when ${invoices.paidPence} > 0 then 'partially_paid'
  else 'issued' end`;
