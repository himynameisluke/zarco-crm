import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, deals, invoices, licenceAccounts, licenceAlerts, organizations } from "@/lib/db/schema";
import { asShown, daysLate } from "@/lib/finance/figures";
import { overdueInSql } from "@/lib/finance/overdue";

import { reasonsFor, type Reason } from "./attention";
import { suggestCompanies, type Company, type Suggestion } from "./match";
import { COVERED_ALERTS } from "./rules";

export type LicenceAccount = typeof licenceAccounts.$inferSelect;
export type LicenceAlert = typeof licenceAlerts.$inferSelect;
export type CompanyRef = { id: string; name: string };
/** Deals made from a customer's licence page carry this tag, so that there is one at a time. */
export const GROWTH_TAG = "licence growth";

export const ACCOUNT_SORTS = [
  { value: "name", label: "Name" },
  { value: "arr", label: "Yearly value" },
  { value: "renews", label: "Renewal date" },
  { value: "seen", label: "Last seen" },
] as const;

export type AccountFilters = { q?: string; status?: string; usage?: string; link?: string; sort?: string };

const like = (column: Parameters<typeof ilike>[0], q: string) => ilike(column, `%${q.replace(/[\\%_]/g, "\\$&")}%`);
const live = (workspaceId: string) => and(eq(licenceAccounts.workspaceId, workspaceId), isNull(licenceAccounts.removedAt));
const withCompany = (workspaceId: string) =>
  and(eq(organizations.id, licenceAccounts.organizationId), eq(organizations.workspaceId, workspaceId));

function whereAccounts(workspaceId: string, f: AccountFilters): SQL | undefined {
  const usage: Record<string, SQL> = {
    near: eq(licenceAccounts.usageState, "warning"),
    over: inArray(licenceAccounts.usageState, ["grace", "exceeded"]),
    ok: eq(licenceAccounts.usageState, "ok"),
  };
  const status = (["active", "trial", "suspended", "offboarded"] as const).find((s) => s === f.status);
  return and(
    f.status === "gone"
      ? and(eq(licenceAccounts.workspaceId, workspaceId), isNotNull(licenceAccounts.removedAt))
      : live(workspaceId),
    status ? eq(licenceAccounts.status, status) : undefined,
    f.usage ? usage[f.usage] : undefined,
    f.link === "none" ? isNull(licenceAccounts.organizationId) : undefined,
    f.q
      ? or(
          like(licenceAccounts.name, f.q),
          like(licenceAccounts.slug, f.q),
          like(licenceAccounts.billingEmail, f.q),
          like(organizations.name, f.q),
        )
      : undefined,
  );
}

// The latest of a person signing in and a deployment checking in, as rules.ts works it out.
const seenAt = sql`greatest(${licenceAccounts.lastUserSeenAt}, (
  select max((d->>'lastHeartbeatAt')::timestamptz) from jsonb_array_elements(${licenceAccounts.deployments}) d))`;

function orderAccounts(sort: string | undefined): SQL[] {
  const first: Record<string, SQL> = {
    arr: desc(licenceAccounts.arrPence),
    renews: sql`${licenceAccounts.renewsAt} asc nulls last`,
    seen: sql`${seenAt} desc nulls last`,
  };
  return [...(sort && first[sort] ? [first[sort]] : []), asc(sql`lower(${licenceAccounts.name})`), asc(licenceAccounts.id)];
}

export type AccountRow = { account: LicenceAccount; company: CompanyRef | null };

export async function listAccounts(
  workspaceId: string,
  filters: AccountFilters,
  paging: { limit: number; offset: number },
): Promise<{ rows: AccountRow[]; total: number }> {
  const where = whereAccounts(workspaceId, filters);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ account: licenceAccounts, company: { id: organizations.id, name: organizations.name } })
      .from(licenceAccounts)
      .leftJoin(organizations, withCompany(workspaceId))
      .where(where)
      .orderBy(...orderAccounts(filters.sort))
      .limit(paging.limit)
      .offset(paging.offset),
    db.select({ total: count() }).from(licenceAccounts).leftJoin(organizations, withCompany(workspaceId)).where(where),
  ]);
  return { rows, total };
}

export type AttentionRow = AccountRow & { reasons: Reason[]; growthDealId: string | null };

/** Every account somebody should look at, the most urgent first. */
export async function accountsNeedingAttention(workspaceId: string): Promise<AttentionRow[]> {
  const now = new Date();
  const [rows, alerts, overdue, growth] = await Promise.all([
    db
      .select({ account: licenceAccounts, company: { id: organizations.id, name: organizations.name } })
      .from(licenceAccounts)
      .leftJoin(organizations, withCompany(workspaceId))
      .where(and(live(workspaceId), ne(licenceAccounts.status, "offboarded"))),
    db
      .select({ accountId: licenceAlerts.licenceAccountId, title: licenceAlerts.title })
      .from(licenceAlerts)
      .where(
        and(
          eq(licenceAlerts.workspaceId, workspaceId),
          eq(licenceAlerts.severity, "critical"),
          isNull(licenceAlerts.acknowledgedAt),
          // The others are reasons of their own.
          notInArray(licenceAlerts.category, COVERED_ALERTS),
        ),
      ),
    db
      .select({
        accountId: invoices.licenceAccountId,
        count: count(),
        oldest: sql<string>`min(${invoices.dueDate})`,
      })
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), overdueInSql(), isNotNull(invoices.licenceAccountId)))
      .groupBy(invoices.licenceAccountId),
    openGrowthDeals(workspaceId),
  ]);
  const late = new Map(overdue.map((o) => [o.accountId, o]));
  return rows
    .map(({ account, company }) => {
      const owes = late.get(account.id);
      return {
        account,
        company,
        growthDealId: company ? (growth.get(company.id) ?? null) : null,
        reasons: reasonsFor(
          account,
          {
            criticalAlerts: alerts.filter((a) => a.accountId === account.id).map((a) => a.title),
            overdueInvoices: owes ? { count: owes.count, daysLate: daysLate(owes.oldest, now) } : { count: 0, daysLate: 0 },
          },
          now,
        ),
      };
    })
    .filter((r) => r.reasons.length > 0)
    .sort((a, b) => a.reasons[0].rank - b.reasons[0].rank || b.account.arrPence - a.account.arrPence || a.account.name.localeCompare(b.account.name));
}

/** The open deal about growing each customer's licence, by company id. */
export async function openGrowthDeals(
  workspaceId: string,
  companyId?: string,
  tx: Pick<typeof db, "select"> = db,
): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: deals.id, companyId: deals.organizationId })
    .from(deals)
    .where(
      and(
        eq(deals.workspaceId, workspaceId),
        companyId ? eq(deals.organizationId, companyId) : isNotNull(deals.organizationId),
        notInArray(deals.stage, ["won", "lost"]),
        sql`${deals.tags} @> array[${GROWTH_TAG}]::text[]`,
      ),
    );
  return new Map(rows.map((r) => [r.companyId!, r.id]));
}

export type LicenceTotals = { accounts: number; arrPence: number; over: number; near: number; suspended: number; trials: number; unlinked: number };

export async function licenceTotals(workspaceId: string): Promise<LicenceTotals> {
  const n = (when: SQL) => sql<number>`(count(*) filter (where ${when}))::int`;
  const notClosed = sql`${licenceAccounts.status} <> 'offboarded'`;
  const [row] = await db
    .select({
      accounts: n(notClosed),
      arrPence: sql<number>`coalesce(sum(${licenceAccounts.arrPence}) filter (where ${licenceAccounts.status} = 'active'), 0)`.mapWith(Number),
      over: n(sql`${notClosed} and ${licenceAccounts.usageState} in ('grace', 'exceeded')`),
      near: n(sql`${notClosed} and ${licenceAccounts.usageState} = 'warning'`),
      suspended: n(sql`${licenceAccounts.status} = 'suspended'`),
      trials: n(sql`${licenceAccounts.status} = 'trial'`),
      unlinked: n(sql`${licenceAccounts.organizationId} is null`),
    })
    .from(licenceAccounts)
    .where(live(workspaceId));
  return row;
}

/** The likeliest companies for each account that has none, by account id. */
export async function suggestionsFor(workspaceId: string, accounts: LicenceAccount[]): Promise<Map<string, Suggestion[]>> {
  const unlinked = accounts.filter((a) => !a.organizationId);
  if (unlinked.length === 0) return new Map();
  const emails = unlinked.flatMap((a) => (a.billingEmail ? [a.billingEmail.toLowerCase()] : []));
  const [companies, people]: [Company[], { email: string | null; companyId: string | null }[]] = await Promise.all([
    db
      .select({ id: organizations.id, name: organizations.name, domain: organizations.domain })
      .from(organizations)
      .where(eq(organizations.workspaceId, workspaceId)),
    emails.length
      ? db
          .select({ email: sql<string>`lower(${contacts.email})`, companyId: contacts.organizationId })
          .from(contacts)
          .where(and(eq(contacts.workspaceId, workspaceId), inArray(sql`lower(${contacts.email})`, emails)))
      : [],
  ]);
  const worksAt = new Map(people.map((p) => [p.email, p.companyId]));
  return new Map(
    unlinked.map((a) => [
      a.id,
      suggestCompanies({ ...a, contactCompanyId: worksAt.get(a.billingEmail?.toLowerCase() ?? "") }, companies),
    ]),
  );
}

/** One account with everything round it, or null if there is no such account here. */
export async function getAccount(workspaceId: string, id: string) {
  const [row] = await db
    .select({ account: licenceAccounts, company: { id: organizations.id, name: organizations.name } })
    .from(licenceAccounts)
    .leftJoin(organizations, withCompany(workspaceId))
    .where(and(eq(licenceAccounts.workspaceId, workspaceId), eq(licenceAccounts.id, id)))
    .limit(1);
  if (!row) return null;
  const { account } = row;
  const inWorkspace = eq(licenceAccounts.workspaceId, workspaceId);
  const [children, [parent], alerts, bills] = await Promise.all([
    db
      .select()
      .from(licenceAccounts)
      .where(and(live(workspaceId), eq(licenceAccounts.parentExternalId, account.externalId)))
      .orderBy(asc(licenceAccounts.name)),
    account.parentExternalId
      ? db
          .select({ id: licenceAccounts.id, name: licenceAccounts.name })
          .from(licenceAccounts)
          .where(and(inWorkspace, eq(licenceAccounts.externalId, account.parentExternalId)))
      : Promise.resolve([]),
    db
      .select()
      .from(licenceAlerts)
      .where(and(eq(licenceAlerts.workspaceId, workspaceId), eq(licenceAlerts.licenceAccountId, id)))
      .orderBy(sql`${licenceAlerts.acknowledgedAt} is not null`, desc(licenceAlerts.raisedAt))
      .limit(50),
    db
      .select()
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.licenceAccountId, id)))
      .orderBy(desc(invoices.issueDate), desc(invoices.number)),
  ]);
  const shown = bills.map(asShown);
  const overdue = shown.filter((i) => i.status === "overdue");
  const reasons = reasonsFor(
    account,
    {
      criticalAlerts: alerts
        .filter((a) => a.severity === "critical" && !a.acknowledgedAt && !COVERED_ALERTS.includes(a.category))
        .map((a) => a.title),
      overdueInvoices: {
        count: overdue.length,
        daysLate: Math.max(0, ...overdue.map((i) => daysLate(i.dueDate))),
      },
    },
    new Date(),
  );
  return { ...row, children, parent: parent ?? null, alerts, invoices: shown, reasons };
}

/** The accounts of one company, for its page. */
export async function accountsOfCompany(workspaceId: string, organizationId: string) {
  const accounts = await db
    .select()
    .from(licenceAccounts)
    .where(and(live(workspaceId), eq(licenceAccounts.organizationId, organizationId)))
    .orderBy(desc(licenceAccounts.arrPence), asc(licenceAccounts.name));
  const alerts = accounts.length
    ? await db
        .select()
        .from(licenceAlerts)
        .where(
          and(
            eq(licenceAlerts.workspaceId, workspaceId),
            inArray(licenceAlerts.licenceAccountId, accounts.map((a) => a.id)),
            isNull(licenceAlerts.acknowledgedAt),
          ),
        )
        .orderBy(desc(licenceAlerts.raisedAt))
    : [];
  return { accounts, alerts };
}
