import "server-only";
import { and, count, desc, eq, ilike, inArray, ne, or } from "drizzle-orm";

import { CONTRACT_STATUSES, type ContractStatus } from "@/app/(app)/renewals/schema";
import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { auditLog, contracts, deals, organizations } from "@/lib/db/schema";
import { getAgreements } from "@/lib/reports/recurring";
import { countedPence, renewsItself, type Agreement, type ContractTerm, type RecurringLicence, type Standing } from "@/lib/reports/recurring-figures";

import { bandOf, needsSomebody, type RenewalBand } from "./rules";

export type Contract = typeof contracts.$inferSelect;
type RenewalDeal = Pick<typeof deals.$inferSelect, "id" | "name" | "stage" | "valuePence" | "currency">;
const renewalDeal = { id: deals.id, name: deals.name, stage: deals.stage, valuePence: deals.valuePence, currency: deals.currency };

export type RenewalRow = {
  key: string;
  kind: "contract" | "licence";
  name: string;
  href: string;
  company: { id: string; name: string } | null;
  ownerId: string | null;
  endsOn: string;
  band: RenewalBand;
  /** It is for somebody here to renew, and nobody has started. The sidebar counts these. */
  waiting: boolean;
  standing: Standing;
  /** What it comes to in a year, whether or not it is counted. */
  yearlyPence: number;
  /** What it adds to the total. */
  countedPence: number;
  currency: string;
  deal: RenewalDeal | null;
  contract: Contract | null;
  /** The term in force, when the contract has already been renewed and holds the next one. */
  running: ContractTerm | null;
  licence: RecurringLicence | null;
};

export type RenewalFilters = { q?: string; kind?: "contract" | "licence"; ownerId?: string };

/** Everything running now, soonest to end first. Ended contracts nobody has decided about come first of all. */
export async function getRenewals(workspaceId: string, noticeDays: number, filters: RenewalFilters = {}): Promise<RenewalRow[]> {
  const today = businessDateString();
  const agreements: Agreement<Contract>[] = (await getAgreements(workspaceId, today)) as Agreement<Contract>[];
  const companyIds = new Set<string>();
  const dealIds = new Set<string>();
  for (const a of agreements) {
    const companyId = a.kind === "contract" ? a.contract.organizationId : a.licence.organizationId;
    if (companyId) companyIds.add(companyId);
    if (a.kind === "contract" && a.contract.renewalDealId) dealIds.add(a.contract.renewalDealId);
  }
  const [companyRows, dealRows] = await Promise.all([
    companyIds.size
      ? db
          .select({ id: organizations.id, name: organizations.name, ownerId: organizations.ownerId })
          .from(organizations)
          .where(and(eq(organizations.workspaceId, workspaceId), inArray(organizations.id, [...companyIds])))
      : [],
    dealIds.size
      ? db
          .select(renewalDeal)
          .from(deals)
          .where(and(eq(deals.workspaceId, workspaceId), inArray(deals.id, [...dealIds])))
      : [],
  ]);
  const companies = new Map(companyRows.map((c) => [c.id, c]));
  const dealsById = new Map(dealRows.map((d) => [d.id, d]));

  const rows = agreements.map((a): RenewalRow => {
    const contract = a.kind === "contract" ? a.contract : null;
    const companyId = contract ? contract.organizationId : (a.licence?.organizationId ?? null);
    const company = companyId ? (companies.get(companyId) ?? null) : null;
    const deal = contract?.renewalDealId ? (dealsById.get(contract.renewalDealId) ?? null) : null;
    return {
      key: contract ? contract.id : a.licence!.id,
      kind: a.kind,
      name: contract ? contract.name : a.licence!.plan,
      href: contract ? `/renewals/${contract.id}` : `/licences/${a.licence!.accountId}`,
      company: company ?? (a.kind === "licence" ? { id: "", name: a.licence.accountName } : null),
      ownerId: contract?.ownerId ?? company?.ownerId ?? null,
      endsOn: a.endsOn,
      // One that renews itself never waits for a decision, even before the job has moved it on.
      band: renewsItself(a) ? "rolling" : a.standing === "one-off" && a.endsOn >= today ? "one-off" : bandOf(a.endsOn, noticeDays, today),
      waiting: contract !== null && needsSomebody(contract, deal?.stage ?? null, noticeDays, today),
      standing: a.standing,
      yearlyPence: a.yearlyPence,
      countedPence: countedPence(a),
      currency: a.currency,
      deal,
      contract,
      running: a.kind === "contract" ? a.running : null,
      licence: a.licence,
    };
  });

  const q = filters.q?.toLowerCase();
  return rows.filter(
    (r) =>
      (!q || r.name.toLowerCase().includes(q) || r.company?.name.toLowerCase().includes(q)) &&
      (!filters.kind || r.kind === filters.kind) &&
      (!filters.ownerId || r.ownerId === filters.ownerId),
  );
}

export type EndedRow = Pick<
  Contract,
  "id" | "name" | "status" | "statusChangedAt" | "billingPeriod" | "startDate" | "endDate" | "valuePence" | "currency"
> & { companyId: string | null; companyName: string | null };

/** Contracts that are over, the most recent first. */
export async function getEndedContracts(
  workspaceId: string,
  filters: { q?: string; status?: string },
  paging: { limit: number; offset: number },
): Promise<{ rows: EndedRow[]; total: number }> {
  const like = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const status = CONTRACT_STATUSES.find((s): s is ContractStatus => s === filters.status && s !== "active");
  const where = and(
    eq(contracts.workspaceId, workspaceId),
    status ? eq(contracts.status, status) : ne(contracts.status, "active"),
    like ? or(ilike(contracts.name, like), ilike(organizations.name, like)) : undefined,
  );
  const join = and(eq(organizations.id, contracts.organizationId), eq(organizations.workspaceId, workspaceId));
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: contracts.id,
        name: contracts.name,
        status: contracts.status,
        statusChangedAt: contracts.statusChangedAt,
        billingPeriod: contracts.billingPeriod,
        startDate: contracts.startDate,
        endDate: contracts.endDate,
        valuePence: contracts.valuePence,
        currency: contracts.currency,
        companyId: organizations.id,
        companyName: organizations.name,
      })
      .from(contracts)
      .leftJoin(organizations, join)
      .where(where)
      .orderBy(desc(contracts.statusChangedAt), desc(contracts.endDate), desc(contracts.id))
      .limit(paging.limit)
      .offset(paging.offset),
    db.select({ total: count() }).from(contracts).leftJoin(organizations, join).where(where),
  ]);
  return { rows, total };
}

export type PastTerm = Pick<Contract, "startDate" | "endDate" | "valuePence" | "currency" | "billingPeriod"> & {
  renewedAt: Date;
  byItself: boolean;
};

/** A contract with everything its page shows, or null if there is no such contract here. */
export async function getContract(workspaceId: string, id: string) {
  const [row] = await db
    .select({
      contract: contracts,
      company: { id: organizations.id, name: organizations.name },
    })
    .from(contracts)
    .leftJoin(organizations, and(eq(organizations.id, contracts.organizationId), eq(organizations.workspaceId, workspaceId)))
    .where(and(eq(contracts.id, id), eq(contracts.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  const linked = [row.contract.dealId, row.contract.renewalDealId].filter((d): d is string => Boolean(d));
  const [dealRows, renewals, agreements] = await Promise.all([
    linked.length
      ? db
          .select(renewalDeal)
          .from(deals)
          .where(and(eq(deals.workspaceId, workspaceId), inArray(deals.id, linked)))
      : [],
    db
      .select({ before: auditLog.before, renewedAt: auditLog.createdAt, via: auditLog.via })
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.entityId, id), eq(auditLog.action, "contract.renewed")))
      .orderBy(desc(auditLog.createdAt))
      .limit(100),
    row.contract.status === "active" && row.contract.billingPeriod !== "one_off" ? getAgreements(workspaceId) : [],
  ]);
  const mine = agreements.find((a) => a.kind === "contract" && a.contract.id === id);
  const history = renewals.map(({ before, renewedAt, via }): PastTerm => {
    const was = before as unknown as Contract;
    return {
      startDate: was.startDate,
      endDate: was.endDate,
      valuePence: was.valuePence,
      currency: was.currency,
      billingPeriod: was.billingPeriod,
      renewedAt,
      byItself: via === "job",
    };
  });
  return {
    ...row,
    sourceDeal: dealRows.find((d) => d.id === row.contract.dealId) ?? null,
    renewalDeal: dealRows.find((d) => d.id === row.contract.renewalDealId) ?? null,
    history,
    standing: mine?.standing ?? null,
    /** The term in force, when the contract has already been renewed and holds the next one. */
    running: mine?.kind === "contract" ? mine.running : null,
    pairedByHand: mine?.kind === "contract" && mine.pairedByHand,
    licence: mine?.licence ?? null,
    /** Live licences of the same company that are counted beside this contract. */
    otherLicences: agreements.flatMap((a) =>
      a.kind === "licence" && a.standing === "counted" && a.licence.organizationId === row.contract.organizationId && row.contract.organizationId
        ? [a.licence]
        : [],
    ),
  };
}
