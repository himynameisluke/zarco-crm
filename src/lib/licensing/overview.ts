import { z } from "zod";

import type { licenceAccounts, licenceAlerts } from "@/lib/db/schema";
import { businessDateString } from "@/lib/dates/business";
import type { SourceInvoice } from "@/lib/finance/source";

import { PortalError } from "./portal";
import { arrPence, productState, renewsAt, worstState } from "./rules";

// Turns the portal's answer into our own shapes. The answer comes from another
// program that changes on its own schedule, so:
//   - fields we do not know are ignored
//   - a whole section missing stops the sync, and nothing is changed
//   - one record that cannot be read is skipped and reported, and the rest go in

const text = z.string().trim().min(1);
const maybeText = z.string().trim().nullish().transform((v) => v || null);
const instant = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "not a date");
const maybeInstant = instant.nullish().transform((v) => v ?? null);
const count = z.number().int().min(0);
const pence = z.number().int().refine(Number.isSafeInteger, "not an amount");

const plan = z.object({
  id: text,
  name: text,
  billingInterval: z.enum(["monthly", "annual"]),
  priceGbpPence: pence,
});

const account = z.object({
  id: text,
  slug: maybeText,
  name: text,
  accountType: z.enum(["direct", "msp"]).catch("direct"),
  parentAccountId: maybeText,
  status: z.enum(["active", "trial", "suspended", "offboarded"]),
  suspendedReason: maybeText,
  billingEmail: maybeText,
  billingContactName: maybeText,
  dataRegion: maybeText,
  createdAt: maybeInstant,
  entitlements: z.array(
    z.object({
      product: text,
      metric: text,
      effectiveLimit: count,
      effectiveUsage: count,
      overageState: z.enum(["ok", "warning", "grace", "exceeded"]).optional().catch(undefined),
      trialExpiresAt: maybeInstant,
      killSwitch: z.boolean().catch(false),
    }),
  ),
  subscriptions: z.array(
    z.object({
      planId: maybeText,
      planName: maybeText,
      status: text,
      periodStart: instant,
      periodEnd: instant,
    }),
  ),
  deployments: z
    .array(
      z.object({
        product: text,
        displayName: text,
        baseUrl: maybeText,
        topology: maybeText,
        provisioningStatus: text,
        lastHeartbeatAt: maybeInstant,
      }),
    )
    .default([]),
  users: z.array(z.object({ status: maybeText, lastSeenAt: maybeInstant })).default([]),
});

const invoice = z.object({
  id: text,
  invoiceNumber: text,
  accountId: text,
  accountName: maybeText,
  status: z.enum(["draft", "issued", "partially_paid", "paid", "overdue", "void"]),
  currency: z.string().trim().regex(/^[a-z]{3}$/i).toUpperCase(),
  issueDate: instant,
  dueDate: instant,
  subtotalPence: pence,
  overagePence: pence.default(0),
  vatPence: pence,
  totalPence: pence,
  amountPaidPence: pence,
  paidAt: maybeInstant,
  poNumber: maybeText,
  lineItems: z
    .array(z.object({ description: text, quantity: z.number(), unitPricePence: pence, totalPence: pence }))
    .default([]),
  payments: z
    .array(z.object({ amountPence: pence, method: text, reference: maybeText, receivedAt: instant }))
    .default([]),
});

const alert = z.object({
  id: text,
  accountId: maybeText,
  severity: z.enum(["info", "warning", "critical"]),
  category: text,
  title: text,
  detail: maybeText,
  acknowledgedAt: maybeInstant,
  createdAt: instant,
});

export type PortalAccount = Omit<
  typeof licenceAccounts.$inferInsert,
  "id" | "workspaceId" | "organizationId" | "linkedBy" | "removedAt" | "syncedAt" | "createdAt"
> &
  Required<Pick<typeof licenceAccounts.$inferInsert, "products" | "subscriptions" | "deployments">> & {
    statusReason: string | null;
    billingEmail: string | null;
    parentExternalId: string | null;
  };
export type PortalAlert = Omit<
  typeof licenceAlerts.$inferInsert,
  "id" | "workspaceId" | "licenceAccountId" | "syncedAt"
> & { accountExternalId: string | null };
export type PortalInvoice = Omit<SourceInvoice, "organizationId" | "licenceAccountId" | "externalUrl"> & {
  accountExternalId: string;
};

type Section<T> = { records: T[]; unreadable: string[]; incomplete: boolean };
export type Overview = {
  accounts: Section<PortalAccount>;
  invoices: Section<PortalInvoice>;
  alerts: Section<PortalAlert>;
  /** What could not be read, in words for the settings page. */
  problems: string[];
};

const SECTIONS = [
  { name: "accounts", from: (o: Loose) => o.accounts },
  { name: "plans", from: (o: Loose) => o.plans },
  { name: "invoices", from: (o: Loose) => (o.billing as Loose | undefined)?.invoices },
  { name: "alerts", from: (o: Loose) => o.opsAlerts },
] as const;
type Loose = Record<string, unknown>;

/** Checks an answer from fetchOverview(). Throws a PortalError if a whole section is missing. */
export function readOverview(answer: unknown): Overview {
  const raw = (answer && typeof answer === "object" ? answer : {}) as Loose;
  const [rawAccounts, rawPlans, rawInvoices, rawAlerts] = SECTIONS.map((s) => s.from(raw));
  const missing = SECTIONS.filter((s) => !Array.isArray(s.from(raw))).map((s) => s.name);
  if (missing.length === SECTIONS.length) {
    throw new PortalError("answer", "Something answered at that address, but it is not the licensing portal.");
  }
  if (missing.length > 0) {
    throw new PortalError("answer", `The portal's answer came without its ${missing.join(" or ")}, so nothing was changed.`);
  }

  const problems: string[] = [];
  const plans = new Map(
    readSection("plan", plan, rawPlans as unknown[], problems).records.map((p) => [p.id, p]),
  );

  const accounts = readSection("account", account, rawAccounts as unknown[], problems);
  if (accounts.records.length === 0 && accounts.unreadable.length + Number(accounts.incomplete) > 0) {
    throw new PortalError("answer", `None of the portal's accounts could be read, so nothing was changed. ${problems[0]}`);
  }
  const invoices = readSection("invoice", invoice, rawInvoices as unknown[], problems);
  const alerts = readSection("alert", alert, rawAlerts as unknown[], problems);

  return {
    accounts: {
      ...accounts,
      records: accounts.records.map((a) => {
        const subscriptions = a.subscriptions.map((s) => {
          const details = s.planId ? plans.get(s.planId) : undefined;
          if (!details) problems.push(`${a.name}: its plan “${s.planName ?? "unnamed"}” has no price, so it counts as £0.`);
          return {
            plan: details?.name ?? s.planName ?? "Unnamed plan",
            status: s.status,
            interval: details?.billingInterval ?? ("annual" as const),
            pricePence: details?.priceGbpPence ?? 0,
            periodStart: s.periodStart,
            periodEnd: s.periodEnd,
          };
        });
        const products = a.entitlements
          .map((e) => ({
            product: e.product,
            metric: e.metric,
            limit: e.effectiveLimit,
            used: e.effectiveUsage,
            state: productState(e.effectiveUsage, e.effectiveLimit, e.overageState),
            trialEndsAt: e.trialExpiresAt,
            blocked: e.killSwitch,
          }))
          // The portal sends them in any order. Ours stays the same from row to row.
          .sort((x, y) => x.product.localeCompare(y.product));
        const people = a.users.filter((u) => u.status !== "revoked");
        const seen = people.flatMap((u) => (u.lastSeenAt ? [Date.parse(u.lastSeenAt)] : []));
        return {
          externalId: a.id,
          slug: a.slug ?? a.id,
          name: a.name,
          accountType: a.accountType,
          parentExternalId: a.parentAccountId,
          status: a.status,
          statusReason: a.status === "active" || a.status === "trial" ? null : a.suspendedReason,
          billingEmail: a.billingEmail,
          billingContactName: a.billingContactName,
          region: a.dataRegion,
          products,
          subscriptions,
          deployments: a.deployments.map((d) => ({
            product: d.product,
            name: d.displayName,
            url: d.baseUrl ?? "",
            topology: d.topology ?? "",
            status: d.provisioningStatus,
            lastHeartbeatAt: d.lastHeartbeatAt,
          })),
          userCount: people.length,
          lastUserSeenAt: seen.length ? new Date(Math.max(...seen)) : null,
          usageState: worstState(products),
          arrPence: arrPence(subscriptions),
          renewsAt: renewsAt(subscriptions),
          externalCreatedAt: a.createdAt ? new Date(a.createdAt) : null,
        };
      }),
    },
    invoices: {
      ...invoices,
      records: invoices.records.map((i) => ({
        externalId: i.id,
        accountExternalId: i.accountId,
        number: i.invoiceNumber,
        customerName: i.accountName ?? "Unknown customer",
        status: i.status,
        currency: i.currency,
        issueDate: businessDateString(new Date(i.issueDate)),
        dueDate: businessDateString(new Date(i.dueDate)),
        // The portal keeps charges for going over the limit apart. They are part of the bill before VAT.
        subtotalPence: i.subtotalPence + i.overagePence,
        vatPence: i.vatPence,
        totalPence: i.totalPence,
        paidPence: i.amountPaidPence,
        paidAt: i.paidAt ? new Date(i.paidAt) : null,
        poNumber: i.poNumber,
        lines: i.lineItems,
        payments: i.payments,
      })),
    },
    alerts: {
      ...alerts,
      records: alerts.records.map((a) => ({
        externalId: a.id,
        accountExternalId: a.accountId,
        severity: a.severity,
        category: a.category,
        title: a.title,
        detail: a.detail,
        acknowledgedAt: a.acknowledgedAt ? new Date(a.acknowledgedAt) : null,
        raisedAt: new Date(a.createdAt),
      })),
    },
    problems,
  };
}

/** Reads each record by itself, so that one bad one does not spoil the rest. The last of two with the same id wins. */
function readSection<T extends { id: string }>(
  noun: string,
  schema: z.ZodType<T>,
  rows: unknown[],
  problems: string[],
): Section<T> {
  const records = new Map<string, T>();
  const unreadable: string[] = [];
  let incomplete = false;
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (parsed.success) {
      records.set(parsed.data.id, parsed.data);
      continue;
    }
    const raw = (row && typeof row === "object" ? row : {}) as Loose;
    if (typeof raw.id === "string" && raw.id.trim()) unreadable.push(raw.id.trim());
    else incomplete = true;
    const name = [raw.name, raw.invoiceNumber, raw.title].find((v) => typeof v === "string") as string | undefined;
    problems.push(`Could not read the ${noun} ${name ? `“${name.slice(0, 80)}”` : "with no name"}: ${whatIsWrong(raw, parsed.error)}.`);
  }
  return { records: [...records.values()], unreadable, incomplete };
}

function whatIsWrong(row: Loose, error: z.ZodError): string {
  const path = error.issues[0].path;
  const value = path.reduce<unknown>((v, key) => (v as Loose | undefined)?.[key as string], row);
  return `${path.join(".") || "it"} is ${value === undefined || value === null ? "missing" : "not in a form the CRM knows"}`;
}
