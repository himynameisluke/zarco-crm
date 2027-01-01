import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import {
  activities,
  authUsers,
  contacts,
  contracts,
  deals,
  emailThreads,
  invoices,
  licenceAccounts,
  licenceAlerts,
  organizations,
  tasks,
} from "@/lib/db/schema";
import { OPEN_TASK_STATUSES } from "@/lib/projects/labels";
import { getWorkspaceSettings } from "@/lib/workspace/settings";
import { requireMcpWorkspace, textResult } from "../context";
import { dateInput } from "../inputs";
import { attentionReasons } from "../licence-attention";
import { formatMoney } from "../money";
import { fromOutside, markOutside, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { withOwnerName } from "./owner-name";

const INVOICE_STATUSES = ["draft", "issued", "partially_paid", "paid", "overdue", "void"] as const;
const UNPAID = ["issued", "partially_paid", "overdue"] as const;

const INVOICE_MONEY_NOTE =
  "Money is returned as formatted strings for quoting to a person, and in *Pence fields as whole pence for arithmetic only.";

/** Everything still to pay, and the part of it that is late. An invoice is late from the day after it was due. */
const isUnpaid = inArray(invoices.status, [...UNPAID]);
const isLate = (today: string) => and(isUnpaid, or(eq(invoices.status, "overdue"), lt(invoices.dueDate, today)));

const invoiceColumns = {
  id: invoices.id,
  number: invoices.number,
  customerName: invoices.customerName,
  organizationId: invoices.organizationId,
  status: invoices.status,
  currency: invoices.currency,
  issueDate: invoices.issueDate,
  dueDate: invoices.dueDate,
  totalPence: invoices.totalPence,
  paidPence: invoices.paidPence,
  paidAt: invoices.paidAt,
};

type InvoiceRow = Pick<
  typeof invoices.$inferSelect,
  "status" | "currency" | "dueDate" | "totalPence" | "paidPence" | "customerName"
>;

function describeInvoice<T extends InvoiceRow>(invoice: T, today: string) {
  const isOpen = (UNPAID as readonly string[]).includes(invoice.status);
  const owedPence = isOpen ? Math.max(0, invoice.totalPence - invoice.paidPence) : 0;
  return {
    ...markOutside(invoice, ["customerName"]),
    status: isOpen && invoice.dueDate < today ? ("overdue" as const) : invoice.status,
    total: formatMoney(invoice.totalPence, invoice.currency, { exact: true }),
    owed: formatMoney(owedPence, invoice.currency, { exact: true }),
    owedPence,
  };
}

/** What is owed and what is late, by currency: amounts in different ones are never added together. */
async function whatIsOwed(where: SQL | undefined, today: string) {
  const rows = await db
    .select({
      currency: invoices.currency,
      unpaidCount: sql<number>`count(*)::int`,
      owedPence: sql<number>`coalesce(sum(greatest(${invoices.totalPence} - ${invoices.paidPence}, 0)), 0)::float8`,
      overdueCount: sql<number>`(count(*) filter (where ${isLate(today)}))::int`,
      overduePence: sql<number>`coalesce(sum(greatest(${invoices.totalPence} - ${invoices.paidPence}, 0)) filter (where ${isLate(today)}), 0)::float8`,
    })
    .from(invoices)
    .where(and(where, isUnpaid))
    .groupBy(invoices.currency);
  return rows.map((r) => ({
    ...r,
    owed: formatMoney(r.owedPence, r.currency, { exact: true }),
    overdue: formatMoney(r.overduePence, r.currency, { exact: true }),
  }));
}

/** Alerts from the licensing portal that nobody has dealt with. */
async function openAlerts(workspaceId: string, accountIds: string[]) {
  if (accountIds.length === 0) return [];
  return db
    .select({
      accountId: licenceAlerts.licenceAccountId,
      severity: licenceAlerts.severity,
      title: licenceAlerts.title,
      detail: licenceAlerts.detail,
      raisedAt: licenceAlerts.raisedAt,
    })
    .from(licenceAlerts)
    .where(
      and(
        eq(licenceAlerts.workspaceId, workspaceId),
        inArray(licenceAlerts.licenceAccountId, accountIds),
        isNull(licenceAlerts.acknowledgedAt),
        ne(licenceAlerts.severity, "info"),
      ),
    )
    .orderBy(desc(licenceAlerts.raisedAt))
    .limit(200);
}

/** What the portal wrote about a licence account. It takes some of it from the customer. */
const PORTAL_TEXT = ["name", "statusReason", "products", "subscriptions"] as const;

const describeAlert = ({ accountId: _, ...alert }: Awaited<ReturnType<typeof openAlerts>>[number]) =>
  markOutside(alert, ["title", "detail"]);

/** The products, plans and dates of a licence account, without the portal's own ids. */
function describeLicence(account: typeof licenceAccounts.$inferSelect) {
  return {
    name: account.name,
    status: account.status,
    statusReason: account.statusReason,
    products: account.products,
    subscriptions: account.subscriptions.map(({ pricePence, ...s }) => ({
      ...s,
      price: formatMoney(pricePence, "GBP"),
      pricePence,
    })),
    userCount: account.userCount,
    lastUserSeenAt: account.lastUserSeenAt,
    yearlyValue: formatMoney(account.arrPence, "GBP"),
    yearlyValuePence: account.arrPence,
    renewsAt: account.renewsAt,
    checkedAt: account.syncedAt,
  };
}

export function registerCommercialTools(server: McpServer) {
  server.registerTool(
    "get_company_overview",
    {
      description:
        "One company's commercial position in a single call: its licences and how much of them it uses, what it owes, its open deals, active contracts, and when we last spoke. Use it to prepare for a call or answer 'where are we with X?'. Use find_organization first if you don't know the id, and get_organization for its contacts and other fields. " +
        INVOICE_MONEY_NOTE,
      inputSchema: { organizationId: z.string().uuid() },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ organizationId }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const [company] = await db
        .select({
          id: organizations.id,
          name: organizations.name,
          domain: organizations.domain,
          lastContactedAt: organizations.lastContactedAt,
          ownerEmail: authUsers.email,
        })
        .from(organizations)
        .leftJoin(authUsers, eq(organizations.ownerId, authUsers.id))
        .where(and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspaceId)));
      if (!company) return textResult({ error: "not_found", id: organizationId });

      const today = businessDateString();
      const ofCompany = and(eq(invoices.workspaceId, workspaceId), eq(invoices.organizationId, organizationId));
      const [licences, owed, recentInvoices, openDeals, activeContracts, openTasks, lastActivities, lastThreads] =
        await Promise.all([
          db
            .select()
            .from(licenceAccounts)
            .where(
              and(
                eq(licenceAccounts.workspaceId, workspaceId),
                eq(licenceAccounts.organizationId, organizationId),
                isNull(licenceAccounts.removedAt),
              ),
            )
            .limit(20),
          whatIsOwed(ofCompany, today),
          db.select(invoiceColumns).from(invoices).where(ofCompany).orderBy(desc(invoices.issueDate)).limit(10),
          db
            .select({
              id: deals.id,
              name: deals.name,
              stage: deals.stage,
              valuePence: deals.valuePence,
              currency: deals.currency,
              closeDate: deals.closeDate,
            })
            .from(deals)
            .where(
              and(
                eq(deals.workspaceId, workspaceId),
                eq(deals.organizationId, organizationId),
                sql`${deals.stage} not in ('won', 'lost')`,
              ),
            )
            .orderBy(asc(deals.closeDate))
            .limit(25),
          db
            .select({
              id: contracts.id,
              name: contracts.name,
              valuePence: contracts.valuePence,
              currency: contracts.currency,
              billingPeriod: contracts.billingPeriod,
              endDate: contracts.endDate,
              autoRenew: contracts.autoRenew,
            })
            .from(contracts)
            .where(
              and(
                eq(contracts.workspaceId, workspaceId),
                eq(contracts.organizationId, organizationId),
                eq(contracts.status, "active"),
              ),
            )
            .orderBy(asc(contracts.endDate))
            .limit(25),
          db.$count(
            tasks,
            and(
              eq(tasks.workspaceId, workspaceId),
              eq(tasks.subjectType, "organization"),
              eq(tasks.subjectId, organizationId),
              inArray(tasks.status, OPEN_TASK_STATUSES),
            ),
          ),
          db
            .select({ type: activities.type, subject: activities.subject, occurredAt: activities.occurredAt })
            .from(activities)
            .where(
              and(
                eq(activities.workspaceId, workspaceId),
                inArray(activities.type, ["call", "meeting", "email"]),
                lte(activities.occurredAt, new Date()),
                or(
                  and(eq(activities.subjectType, "organization"), eq(activities.subjectId, organizationId)),
                  and(
                    eq(activities.subjectType, "contact"),
                    inArray(
                      activities.subjectId,
                      db
                        .select({ id: contacts.id })
                        .from(contacts)
                        .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.organizationId, organizationId))),
                    ),
                  ),
                ),
              ),
            )
            .orderBy(desc(activities.occurredAt))
            .limit(5),
          db
            .select({
              id: emailThreads.id,
              subject: emailThreads.subject,
              lastMessageAt: emailThreads.lastMessageAt,
              lastDirection: emailThreads.lastDirection,
            })
            .from(emailThreads)
            .where(and(eq(emailThreads.workspaceId, workspaceId), eq(emailThreads.organizationId, organizationId)))
            .orderBy(desc(emailThreads.lastMessageAt))
            .limit(5),
        ]);
      const alerts = await openAlerts(workspaceId, licences.map((l) => l.id));

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        organization: withOwnerName(company),
        licences: licences.map((account) => ({
          ...markOutside(describeLicence(account), PORTAL_TEXT),
          alerts: alerts.filter((a) => a.accountId === account.id).map(describeAlert),
        })),
        invoices: {
          owedByCurrency: owed,
          recent: recentInvoices.map((i) => describeInvoice(i, today)),
        },
        openDeals: openDeals.map((d) => ({ ...d, value: formatMoney(d.valuePence, d.currency) })),
        activeContracts: activeContracts.map((c) => ({ ...c, value: formatMoney(c.valuePence, c.currency) })),
        openTaskCount: openTasks,
        lastContact: {
          lastContactedAt: company.lastContactedAt,
          activities: lastActivities.map(({ subject, ...a }) => ({ ...a, ...fromOutside({ subject }) })),
          emailThreads: lastThreads.map(({ subject, lastDirection, ...t }) => ({
            ...t,
            lastMessageFrom: lastDirection === "in" ? "them" : "us",
            ...fromOutside({ subject }),
          })),
        },
      });
    },
  );

  server.registerTool(
    "list_invoices",
    {
      description:
        "List invoices with optional filters, newest first, with totals of what is owed across everything that matches. status 'unpaid' covers issued, part paid and overdue; an invoice counts as overdue from the day after its due date. Default limit 50. Invoices are read-only copies from the billing system. " +
        INVOICE_MONEY_NOTE,
      inputSchema: {
        status: z.enum([...INVOICE_STATUSES, "unpaid"]).optional(),
        organizationId: z.string().uuid().optional(),
        issuedFrom: dateInput.optional(),
        issuedTo: dateInput.optional(),
        dueBefore: dateInput.optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ status, organizationId, issuedFrom, issuedTo, dueBefore, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const today = businessDateString();
      const byStatus = {
        unpaid: isUnpaid,
        overdue: isLate(today),
        issued: and(eq(invoices.status, "issued"), gte(invoices.dueDate, today)),
        partially_paid: and(eq(invoices.status, "partially_paid"), gte(invoices.dueDate, today)),
      };
      const where = and(
        eq(invoices.workspaceId, workspaceId),
        status && (status in byStatus ? byStatus[status as keyof typeof byStatus] : eq(invoices.status, status as "paid")),
        organizationId ? eq(invoices.organizationId, organizationId) : undefined,
        issuedFrom ? gte(invoices.issueDate, issuedFrom) : undefined,
        issuedTo ? lte(invoices.issueDate, issuedTo) : undefined,
        dueBefore ? lt(invoices.dueDate, dueBefore) : undefined,
      );
      const [rows, total, owed] = await Promise.all([
        db.select(invoiceColumns).from(invoices).where(where).orderBy(desc(invoices.issueDate), desc(invoices.number)).limit(limit),
        db.$count(invoices, where),
        whatIsOwed(where, today),
      ]);
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        total,
        owedByCurrency: owed,
        invoices: rows.map((i) => describeInvoice(i, today)),
      });
    },
  );

  server.registerTool(
    "list_licence_accounts_needing_attention",
    {
      description:
        "Licence accounts somebody should look at, with the reasons, most urgent first: suspended, over or close to a limit, payment late, a trial about to end, a renewal coming up, or a deployment that has stopped checking in. Accounts with nothing wrong are left out. The figures are a read-only copy from the licensing portal; checkedAt says how recent.",
      inputSchema: { limit: z.number().int().min(1).max(100).default(50) },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const { renewalNoticeDays } = await getWorkspaceSettings(workspaceId);
      const accounts = await db
        .select()
        .from(licenceAccounts)
        .where(and(eq(licenceAccounts.workspaceId, workspaceId), isNull(licenceAccounts.removedAt)))
        .orderBy(desc(licenceAccounts.arrPence))
        .limit(2000);
      const now = new Date();
      const found = accounts
        .map((account) => ({ account, reasons: attentionReasons(account, { now, renewalNoticeDays }) }))
        .filter((a) => a.reasons.length > 0)
        .sort((a, b) => Number(b.reasons[0].urgency === "now") - Number(a.reasons[0].urgency === "now"));
      const shown = found.slice(0, limit);
      const alerts = await openAlerts(workspaceId, shown.map((a) => a.account.id));
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: shown.length,
        total: found.length,
        accountsChecked: accounts.length,
        accounts: shown.map(({ account, reasons }) => ({
          organizationId: account.organizationId,
          // A reason can quote the portal.
          ...markOutside({ reasons, ...describeLicence(account) }, ["reasons", ...PORTAL_TEXT]),
          alerts: alerts.filter((a) => a.accountId === account.id).map(describeAlert),
        })),
      });
    },
  );
}
