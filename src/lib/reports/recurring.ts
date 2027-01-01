import "server-only";
import { and, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { auditLog, contracts, licenceAccounts, type LicenceSubscription } from "@/lib/db/schema";
import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { getIntegration } from "@/lib/integrations/store";
import { readSyncState } from "@/lib/licensing/sync-state";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import {
  agreementsOf,
  quarterStart,
  summarise,
  withRunningTerms,
  type ContractTerm,
  type RecurringContract,
  type RecurringRevenue,
} from "./recurring-figures";

export type { RecurringRevenue } from "./recurring-figures";

/** Contracts that were renewed early, with the term each of them is still in. */
async function addRunningTerms<C extends RecurringContract>(workspaceId: string, rows: C[], today: string): Promise<C[]> {
  const upcoming = rows.filter((c) => c.startDate > today).map((c) => c.id);
  if (upcoming.length === 0) return rows;
  const [history, replaced] = await Promise.all([
    db
      .select({ contractId: auditLog.entityId, before: auditLog.before })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "contract.renewed"),
          inArray(auditLog.entityId, upcoming),
        ),
      )
      .orderBy(desc(auditLog.createdAt)),
    db
      .select()
      .from(contracts)
      .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.status, "renewed"), gte(contracts.endDate, today)))
      .orderBy(contracts.endDate),
  ]);
  return withRunningTerms(rows, {
    history: history.map((h) => ({ contractId: h.contractId, term: h.before as unknown as ContractTerm })),
    replaced,
    today,
  });
}

/** Every live agreement with a customer, from contracts and licences together, each counted once. */
export async function getAgreements(workspaceId: string, today = businessDateString()) {
  const [contractRows, licenceRows, integration] = await Promise.all([
    db
      .select()
      .from(contracts)
      .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.status, "active"))),
    db
      .select({
        accountId: licenceAccounts.id,
        accountName: licenceAccounts.name,
        organizationId: licenceAccounts.organizationId,
        status: licenceAccounts.status,
        subscriptions: licenceAccounts.subscriptions,
      })
      .from(licenceAccounts)
      .where(
        and(
          eq(licenceAccounts.workspaceId, workspaceId),
          isNull(licenceAccounts.removedAt),
          inArray(licenceAccounts.status, ["active", "suspended"]),
        ),
      ),
    getIntegration(workspaceId, "licensing"),
  ]);
  return agreementsOf({
    contracts: await addRunningTerms(workspaceId, contractRows, today),
    licences: licenceRows.flatMap(({ subscriptions, status, ...account }) =>
      (subscriptions as LicenceSubscription[]).map((s, i) => ({
        ...s,
        ...account,
        id: `${account.accountId}:${i}`,
        suspended: status === "suspended",
      })),
    ),
    overlap: readSyncState(integration?.syncState).overlap,
    today,
  });
}

/**
 * Recurring revenue, for Renewals, Reports and Home alike. All three must call
 * this rather than add up contracts themselves. Nothing is converted: `arr` and
 * `mrr` keep each currency apart.
 */
export async function getRecurringRevenue(workspaceId: string, today = businessDateString()): Promise<RecurringRevenue> {
  // From midnight in the UK, which in summer is an hour before midnight UTC.
  const since = parseBusinessDateTime(`${quarterStart(today)}T00:00`)!;
  const [agreements, settings, changed, renewals] = await Promise.all([
    getAgreements(workspaceId, today),
    getWorkspaceSettings(workspaceId),
    db
      .select({
        id: contracts.id,
        status: contracts.status,
        billingPeriod: contracts.billingPeriod,
        statusChangedAt: contracts.statusChangedAt,
      })
      .from(contracts)
      .where(
        and(
          eq(contracts.workspaceId, workspaceId),
          or(eq(contracts.status, "renewed"), eq(contracts.status, "lapsed")),
          gte(contracts.statusChangedAt, since),
        ),
      ),
    // A contract that rolls forward stays active, so the renewal itself is in the history.
    db
      .selectDistinct({ id: contracts.id })
      .from(auditLog)
      .innerJoin(contracts, and(eq(contracts.id, auditLog.entityId), eq(contracts.workspaceId, workspaceId)))
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "contract.renewed"),
          gte(auditLog.createdAt, since),
        ),
      ),
  ]);
  return summarise(agreements, {
    today,
    noticeDays: settings.renewalNoticeDays,
    changed,
    renewedInPlace: renewals.map((r) => r.id),
  });
}
