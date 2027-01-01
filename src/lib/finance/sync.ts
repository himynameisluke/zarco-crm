import "server-only";
import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { invoices, organizations } from "@/lib/db/schema";
import { businessDateString } from "@/lib/dates/business";
import { tell } from "@/lib/notifications/tell";

import { invoiceEvent, type Before } from "./events";
import { isOpen, missingFrom, statusOn } from "./figures";
import type { FinanceSource, InvoiceStatus } from "./source";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const OPEN: InvoiceStatus[] = ["issued", "partially_paid", "overdue"];

const summary = (now: Date) => ({
  title: (count: number) => `${count} invoices have changed`,
  href: "/invoices",
  key: `invoices-changed:${now.toISOString()}`,
});

/** One sync at a time for each workspace's invoices, whatever they come from. */
const lockInvoices = (tx: Tx, workspaceId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('invoices'), hashtext(${workspaceId}))`);

/** Events for invoices just written, given what they were before. */
async function tellAbout(
  tx: Tx,
  args: { workspaceId: string; memberIds: string[]; ids: string[]; before: (id: string) => Before; since: Date | null; now: Date },
) {
  if (args.ids.length === 0) return;
  const rows = await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      customerName: invoices.customerName,
      organizationId: invoices.organizationId,
      ownerId: organizations.ownerId,
      status: invoices.status,
      currency: invoices.currency,
      dueDate: invoices.dueDate,
      totalPence: invoices.totalPence,
      paidPence: invoices.paidPence,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .leftJoin(organizations, eq(organizations.id, invoices.organizationId))
    .where(and(eq(invoices.workspaceId, args.workspaceId), inArray(invoices.id, args.ids)));
  const events = rows.flatMap((row) => invoiceEvent(row, args.before(row.id), args.since) ?? []);
  await tell(tx, { workspaceId: args.workspaceId, memberIds: args.memberIds, events, summary: summary(args.now) });
}

/**
 * Copies every invoice from a source, and tells people about the ones that have
 * become overdue or been paid since last time.
 *
 * Nothing is deleted. An unpaid invoice that the source no longer has is marked
 * void, because nobody owes it. One that was paid stays as it was.
 */
export async function syncInvoices(
  workspaceId: string,
  source: FinanceSource,
  { memberIds, acceptMissing = false }: { memberIds: string[]; acceptMissing?: boolean },
): Promise<{ invoices: number; gone: number; held: number }> {
  const answer = await source.read();
  const now = new Date();
  const today = businessDateString(now);

  return db.transaction(async (tx) => {
    await lockInvoices(tx, workspaceId);
    const mine = and(eq(invoices.workspaceId, workspaceId), eq(invoices.source, source.id));
    const known = await tx
      .select({ id: invoices.id, externalId: invoices.externalId, status: invoices.status, syncedAt: invoices.syncedAt })
      .from(invoices)
      .where(mine);
    const before = new Map(known.map((k) => [k.externalId, k]));
    const since = known.length ? new Date(Math.max(...known.map((k) => k.syncedAt.getTime()))) : null;

    const changed = new Map<string, Before>();
    for (let i = 0; i < answer.invoices.length; i += 200) {
      const chunk = answer.invoices.slice(i, i + 200).map((invoice) => ({
        ...invoice,
        workspaceId,
        source: source.id,
        status: statusOn(invoice.status, invoice.dueDate, today),
        syncedAt: now,
      }));
      const written = await tx
        .insert(invoices)
        .values(chunk)
        .onConflictDoUpdate({
          target: [invoices.workspaceId, invoices.source, invoices.externalId],
          set: {
            number: sql`excluded.number`,
            organizationId: sql`excluded.organization_id`,
            licenceAccountId: sql`excluded.licence_account_id`,
            customerName: sql`excluded.customer_name`,
            status: sql`excluded.status`,
            currency: sql`excluded.currency`,
            issueDate: sql`excluded.issue_date`,
            dueDate: sql`excluded.due_date`,
            subtotalPence: sql`excluded.subtotal_pence`,
            vatPence: sql`excluded.vat_pence`,
            totalPence: sql`excluded.total_pence`,
            paidPence: sql`excluded.paid_pence`,
            paidAt: sql`excluded.paid_at`,
            poNumber: sql`excluded.po_number`,
            lines: sql`excluded.lines`,
            payments: sql`excluded.payments`,
            externalUrl: sql`excluded.external_url`,
            syncedAt: sql`excluded.synced_at`,
          },
        })
        .returning({ id: invoices.id, externalId: invoices.externalId, status: invoices.status });
      for (const row of written) {
        const was = before.get(row.externalId) ?? null;
        if (was?.status !== row.status) changed.set(row.id, was);
      }
    }

    // An invoice belongs to whichever company its licence account does now, even
    // if somebody linked the account while this was running.
    await tx.execute(sql`
      update invoices i set organization_id = a.organization_id
      from licence_accounts a
      where a.id = i.licence_account_id and i.workspace_id = ${workspaceId}
        and i.organization_id is distinct from a.organization_id`);

    const open = known.filter((k) => isOpen(k.status) || k.status === "draft").map((k) => k.externalId);
    const { gone, held } = missingFrom({
      known: open,
      returned: [...answer.invoices.map((i) => i.externalId), ...answer.unreadable],
      incomplete: answer.incomplete,
      accepted: acceptMissing,
    });
    if (gone.length > 0) {
      await tx.update(invoices).set({ status: "void" }).where(and(mine, inArray(invoices.externalId, gone)));
    }

    await tellAbout(tx, {
      workspaceId,
      memberIds,
      ids: [...changed.keys()],
      before: (id) => changed.get(id) ?? null,
      since,
      now,
    });
    return { invoices: answer.invoices.length, gone: gone.length, held };
  });
}

/**
 * Marks invoices overdue once their due date has passed, and tells people. It
 * goes by the calendar, so it works on a day when a source cannot be reached.
 */
export async function markOverdueInvoices(workspaceId: string, memberIds: string[]): Promise<number> {
  const now = new Date();
  return db.transaction(async (tx) => {
    await lockInvoices(tx, workspaceId);
    const rows = await tx
      .update(invoices)
      .set({ status: "overdue" })
      .where(
        and(
          eq(invoices.workspaceId, workspaceId),
          inArray(invoices.status, OPEN.filter((s) => s !== "overdue")),
          lt(invoices.dueDate, businessDateString(now)),
        ),
      )
      .returning({ id: invoices.id });
    await tellAbout(tx, {
      workspaceId,
      memberIds,
      ids: rows.map((r) => r.id),
      before: () => ({ status: "issued" }),
      since: now,
      now,
    });
    return rows.length;
  });
}
