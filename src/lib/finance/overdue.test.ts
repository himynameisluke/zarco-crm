import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { getSidebarCounts } from "@/lib/nav/counts";
import { addDays } from "@/lib/renewals/dates";
import { getOverdueInvoices } from "@/lib/reports/home";
import { findRecords, searchRecords } from "@/lib/search/query";
import { searchTerms } from "@/lib/search/text";

import { shownStatus } from "./figures";
import { overdueInSql, owedInSql, statusInSql } from "./overdue";
import { getInvoiceFigures, listInvoices } from "./queries";

describe.skipIf(!testDatabase)("one rule for overdue, against a real database", () => {
  const today = businessDateString();
  let ws: TestWorkspace;

  beforeAll(async () => {
    ws = await testWorkspace();
    const statuses = ["draft", "issued", "partially_paid", "paid", "overdue", "void"] as const;
    const rows = statuses.flatMap((status) =>
      [-40, -1, 0, 20].flatMap((days) =>
        [0, 400, 1000].map((paidPence, i) => ({
          workspaceId: ws.id, source: "licensing" as const, externalId: `${status}${days}:${paidPence}`, number: `INV ${status} ${days} ${paidPence}`,
          customerName: "Acme", status, currency: i === 1 ? "EUR" : "GBP", issueDate: "2026-01-01",
          dueDate: addDays(today, days), totalPence: 1000, paidPence,
        })),
      ),
    );
    await db.insert(t.invoices).values(rows);
  });

  it("is the same in SQL as in code, for every status, date and amount", async () => {
    const rows = await db.select({ invoice: t.invoices, inSql: statusInSql() }).from(t.invoices).where(eq(t.invoices.workspaceId, ws.id));
    expect(rows).toHaveLength(72);
    for (const { invoice, inSql } of rows) expect([invoice.number, inSql]).toEqual([invoice.number, shownStatus(invoice)]);
  });

  it("gives every page the same invoices", async () => {
    const list = (view: "overdue" | "owed") => listInvoices(ws.id, { view }, { limit: 100, offset: 0 });
    const [figures, home, sidebar, overdue, owed, found] = await Promise.all([
      getInvoiceFigures(ws.id),
      getOverdueInvoices(ws.id),
      getSidebarCounts(ws.id, ws.userId),
      list("overdue"),
      list("owed"),
      searchRecords(ws.id, searchTerms("INV")!, { kinds: ["invoice"], limit: 100 }),
    ]);
    // Three statuses that are open, two days that are past, and two amounts that leave something to pay.
    expect(figures.overdue).toEqual({ count: 12, totals: [{ currency: "GBP", pence: 6000 }, { currency: "EUR", pence: 3600 }] });
    expect(home).toEqual({ count: 12, owed: figures.overdue.totals });
    expect(Number(sidebar.invoices)).toBe(12);
    expect(overdue.total).toBe(12);
    expect(overdue.rows.every((r) => r.status === "overdue")).toBe(true);
    expect(owed.total).toBe(figures.owed.count);
    expect(found[0].hits.filter((h) => /· overdue ·/i.test(h.detail))).toHaveLength(12);
    const [late] = overdue.rows;
    expect((await findRecords(ws.id, [{ kind: "invoice", id: late.id }]))[0].detail).toMatch(/· overdue ·/i);
    for (const [rule, count] of [[overdueInSql(), 12], [owedInSql, figures.owed.count]] as const) {
      expect(await db.$count(t.invoices, and(eq(t.invoices.workspaceId, ws.id), rule))).toBe(count);
    }
  });
});
