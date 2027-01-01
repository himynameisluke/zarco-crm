import "server-only";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { integrations, licenceAccounts, licenceAlerts, organizations } from "@/lib/db/schema";
import { missingFrom } from "@/lib/finance/figures";
import type { FinanceSource } from "@/lib/finance/source";
import { markOverdueInvoices, syncInvoices } from "@/lib/finance/sync";
import { getIntegration, getIntegrationSecret } from "@/lib/integrations/store";
import { notify } from "@/lib/notifications/notify";
import { tell } from "@/lib/notifications/tell";
import { getWorkspaceMembers, type WorkspaceMember } from "@/lib/workspace/members";

import { accountEvents, alertEvent } from "./events";
import { afterLink, markAsCustomer } from "./link";
import { certainMatch, indexCompanies } from "./match";
import { readOverview, type Overview, type PortalAccount } from "./overview";
import { fetchOverview, PortalError } from "./portal";
import { readSyncState, type SyncState } from "./sync-state";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const connection = (workspaceId: string) =>
  and(eq(integrations.workspaceId, workspaceId), eq(integrations.provider, "licensing"));

/** Thrown when the connection was changed or removed while the portal was answering. */
class ConnectionChanged extends Error {}

/** Takes the connection's row for the rest of the transaction. One sync, save or removal at a time. */
async function lockConnection(tx: Tx, workspaceId: string, url: string): Promise<SyncState> {
  const [row] = await tx
    .select({ config: integrations.config, syncState: integrations.syncState })
    .from(integrations)
    .where(connection(workspaceId))
    .for("update");
  if (!row || row.config.url !== url) throw new ConnectionChanged();
  return readSyncState(row.syncState);
}

export type SyncResult = { accounts: number; invoices: number } | { skipped: string };

/** Brings one workspace up to date with its licensing portal. Problems are recorded for the settings page, not thrown. */
export async function syncLicensing(workspaceId: string): Promise<SyncResult> {
  const integration = await getIntegration(workspaceId, "licensing");
  const members = await getWorkspaceMembers(workspaceId);
  const memberIds = members.map((m) => m.id);
  // By the calendar, so it still happens on a day when the portal is down.
  await markOverdueInvoices(workspaceId, memberIds);
  if (!integration?.hasSecret) return { skipped: "not connected" };

  const url = integration.config.url ?? "";
  try {
    const key = await getIntegrationSecret(workspaceId, "licensing");
    if (!key) throw new PortalError("key", "The saved key cannot be read any more. Enter it again.");
    const overview = readOverview(await fetchOverview({ url, key }));
    return await saveOverview({ workspaceId, url, overview, memberIds });
  } catch (error) {
    if (error instanceof ConnectionChanged) return { skipped: "connection changed" };
    if (!(error instanceof PortalError)) {
      await recordFailure(workspaceId, url, "The portal answered, but its answer could not be saved.", false, members);
      throw error;
    }
    await recordFailure(workspaceId, url, error.message, error.problem !== "down", members);
    return { skipped: error.message };
  }
}

/** The portal is often back in a few minutes. Only say it is down after this long. */
const PATIENCE_MS = 60 * 60_000;

async function recordFailure(workspaceId: string, url: string, message: string, needsSomebody: boolean, members: WorkspaceMember[]) {
  await db.transaction(async (tx) => {
    const state = await lockConnection(tx, workspaceId, url).catch((error: unknown) => {
      if (error instanceof ConnectionChanged) return null;
      throw error;
    });
    if (!state) return;
    const failingSince = state.failingSince ?? new Date().toISOString();
    await tx
      .update(integrations)
      .set({
        status: "error",
        lastError: message.slice(0, 500),
        syncState: { ...state, failingSince },
        updatedAt: new Date(),
      })
      .where(connection(workspaceId));
    if (!needsSomebody && Date.now() - Date.parse(failingSince) < PATIENCE_MS) return;
    await notify(
      {
        workspaceId,
        userIds: members.filter((m) => m.role !== "member").map((m) => m.id),
        kind: "sync_problem",
        title: "Licences and invoices have stopped updating",
        body: message,
        href: "/settings/integrations",
        dedupeKey: `licensing-sync:${failingSince}`,
      },
      tx,
    );
  });
}

async function saveOverview(args: {
  workspaceId: string;
  url: string;
  overview: Overview;
  memberIds: string[];
}): Promise<SyncResult> {
  const { workspaceId, url, overview, memberIds } = args;
  const now = new Date();

  const { accountIds, state, held } = await db.transaction(async (tx) => {
    const state = await lockConnection(tx, workspaceId, url);
    const saved = await saveAccounts(tx, { workspaceId, overview, state, now });
    const events = await saveAlerts(tx, { workspaceId, overview, accounts: saved.byExternalId, firstSync: !state.lastRunAt, now });
    await tell(tx, {
      workspaceId,
      memberIds,
      events: [...saved.events, ...events],
      summary: {
        title: (count) => `${count} things have changed with your customers' licences`,
        href: "/licences",
        key: `licences-changed:${now.toISOString()}`,
      },
    });
    await tx
      .update(integrations)
      .set({ syncState: { ...state, conditions: saved.conditions, lastRunAt: now.toISOString() } })
      .where(connection(workspaceId));
    return { accountIds: saved.byExternalId, state, held: saved.held };
  });

  const result = await syncInvoices(workspaceId, licensingInvoices(url, overview, accountIds), {
    memberIds,
    acceptMissing: state.acceptMissing,
  });

  await db.transaction(async (tx) => {
    const latest = await lockConnection(tx, workspaceId, url);
    await tx
      .update(integrations)
      .set({
        status: "connected",
        lastError: null,
        lastSyncedAt: now,
        updatedAt: now,
        syncState: {
          ...latest,
          problems: overview.problems.slice(0, 50),
          held: { accounts: held, invoices: result.held },
          acceptMissing: false,
          failingSince: null,
        },
      })
      .where(connection(workspaceId));
  });
  return { accounts: overview.accounts.records.length, invoices: result.invoices };
}

type Saved = { id: string; name: string; organizationId: string | null; ownerId: string | null };

async function saveAccounts(
  tx: Tx,
  { workspaceId, overview, state, now }: { workspaceId: string; overview: Overview; state: SyncState; now: Date },
) {
  const { records, unreadable, incomplete } = overview.accounts;
  const mine = eq(licenceAccounts.workspaceId, workspaceId);
  const before = new Map(
    (
      await tx
        .select({ externalId: licenceAccounts.externalId, status: licenceAccounts.status, removedAt: licenceAccounts.removedAt })
        .from(licenceAccounts)
        .where(mine)
    ).map((a) => [a.externalId, a]),
  );

  for (let i = 0; i < records.length; i += 200) {
    await tx
      .insert(licenceAccounts)
      .values(records.slice(i, i + 200).map((a) => ({ ...a, workspaceId, syncedAt: now })))
      .onConflictDoUpdate({
        target: [licenceAccounts.workspaceId, licenceAccounts.externalId],
        // Everything from the portal. Which company it belongs to is ours, and is left alone.
        set: {
          slug: sql`excluded.slug`,
          name: sql`excluded.name`,
          accountType: sql`excluded.account_type`,
          parentExternalId: sql`excluded.parent_external_id`,
          status: sql`excluded.status`,
          statusReason: sql`excluded.status_reason`,
          billingEmail: sql`excluded.billing_email`,
          billingContactName: sql`excluded.billing_contact_name`,
          region: sql`excluded.region`,
          products: sql`excluded.products`,
          subscriptions: sql`excluded.subscriptions`,
          deployments: sql`excluded.deployments`,
          userCount: sql`excluded.user_count`,
          lastUserSeenAt: sql`excluded.last_user_seen_at`,
          usageState: sql`excluded.usage_state`,
          arrPence: sql`excluded.arr_pence`,
          renewsAt: sql`excluded.renews_at`,
          externalCreatedAt: sql`excluded.external_created_at`,
          removedAt: null,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }

  const { gone, held } = missingFrom({
    known: [...before.values()].filter((a) => !a.removedAt).map((a) => a.externalId),
    returned: [...records.map((a) => a.externalId), ...unreadable],
    incomplete,
    accepted: state.acceptMissing,
  });
  if (gone.length > 0) {
    await tx.update(licenceAccounts).set({ removedAt: now }).where(and(mine, inArray(licenceAccounts.externalId, gone)));
  }

  await linkTheCertain(tx, workspaceId, records);

  const rows = await tx
    .select({
      id: licenceAccounts.id,
      externalId: licenceAccounts.externalId,
      name: licenceAccounts.name,
      organizationId: licenceAccounts.organizationId,
      ownerId: organizations.ownerId,
    })
    .from(licenceAccounts)
    .leftJoin(organizations, eq(organizations.id, licenceAccounts.organizationId))
    .where(mine);
  const byExternalId = new Map<string, Saved>(rows.map((r) => [r.externalId, r]));

  // Accounts that have gone are forgotten, so one that comes back starts afresh.
  // Accounts we could not read, or do not believe have gone, are remembered.
  const forgotten = new Set(gone);
  const conditions = Object.fromEntries(Object.entries(state.conditions).filter(([id]) => !forgotten.has(id)));
  const events = [];
  for (const account of records) {
    const saved = byExternalId.get(account.externalId)!;
    const result = accountEvents(account, saved, state.conditions[account.externalId], now);
    conditions[account.externalId] = result.conditions;
    events.push(...result.events);
    const was = before.get(account.externalId);
    if (saved.organizationId && was && was.status !== account.status) {
      await markAsCustomer(tx, { workspaceId, status: account.status }, saved.organizationId);
    }
  }
  return { byExternalId, conditions, events, held };
}

/** Links accounts nobody has decided about, where there is only one company it can be. */
async function linkTheCertain(tx: Tx, workspaceId: string, records: PortalAccount[]) {
  const undecided = await tx
    .select({ id: licenceAccounts.id, externalId: licenceAccounts.externalId })
    .from(licenceAccounts)
    .where(
      and(
        eq(licenceAccounts.workspaceId, workspaceId),
        isNull(licenceAccounts.organizationId),
        isNull(licenceAccounts.linkedBy),
        isNull(licenceAccounts.removedAt),
      ),
    );
  if (undecided.length === 0) return;
  const index = indexCompanies(
    await tx
      .select({ id: organizations.id, name: organizations.name, domain: organizations.domain })
      .from(organizations)
      .where(eq(organizations.workspaceId, workspaceId)),
  );
  const accounts = new Map(records.map((a) => [a.externalId, a]));
  for (const { id, externalId } of undecided) {
    const account = accounts.get(externalId);
    if (!account) continue;
    const parent = account.parentExternalId ? accounts.get(account.parentExternalId) : undefined;
    const organizationId = certainMatch({ ...account, parentBillingEmail: parent?.billingEmail }, index);
    if (!organizationId) continue;
    // A person may have linked it in the meantime. Theirs stands.
    const [linked] = await tx
      .update(licenceAccounts)
      .set({ organizationId })
      .where(and(eq(licenceAccounts.id, id), isNull(licenceAccounts.organizationId), isNull(licenceAccounts.linkedBy)))
      .returning({ id: licenceAccounts.id });
    if (linked) await afterLink(tx, { id, workspaceId, name: account.name, status: account.status }, organizationId, null);
  }
}

async function saveAlerts(
  tx: Tx,
  args: { workspaceId: string; overview: Overview; accounts: Map<string, Saved>; firstSync: boolean; now: Date },
) {
  const { workspaceId, accounts, now } = args;
  const { records, unreadable, incomplete } = args.overview.alerts;
  const mine = eq(licenceAlerts.workspaceId, workspaceId);
  const known = new Set(
    (await tx.select({ externalId: licenceAlerts.externalId }).from(licenceAlerts).where(mine)).map((a) => a.externalId),
  );
  for (let i = 0; i < records.length; i += 200) {
    await tx
      .insert(licenceAlerts)
      .values(
        records.slice(i, i + 200).map(({ accountExternalId, ...alert }) => ({
          ...alert,
          workspaceId,
          licenceAccountId: accounts.get(accountExternalId ?? "")?.id ?? null,
          syncedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [licenceAlerts.workspaceId, licenceAlerts.externalId],
        set: {
          licenceAccountId: sql`excluded.licence_account_id`,
          severity: sql`excluded.severity`,
          category: sql`excluded.category`,
          title: sql`excluded.title`,
          detail: sql`excluded.detail`,
          acknowledgedAt: sql`excluded.acknowledged_at`,
          raisedAt: sql`excluded.raised_at`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
  if (!incomplete) {
    // The portal only sends its latest alerts. One it no longer sends is no longer waiting for anybody.
    const sent = [...records.map((a) => a.externalId), ...unreadable];
    await tx
      .update(licenceAlerts)
      .set({ acknowledgedAt: now })
      .where(
        and(mine, isNull(licenceAlerts.acknowledgedAt), sent.length ? notInArray(licenceAlerts.externalId, sent) : undefined),
      );
  }
  if (args.firstSync) return [];
  return records
    .filter((a) => !known.has(a.externalId))
    .flatMap((a) => alertEvent(a, accounts.get(a.accountExternalId ?? "") ?? null) ?? []);
}

/** The portal as a source of invoices, from an answer that has already been read. */
function licensingInvoices(url: string, overview: Overview, accounts: Map<string, Saved>): FinanceSource {
  return {
    id: "licensing",
    read: async () => ({
      unreadable: overview.invoices.unreadable,
      incomplete: overview.invoices.incomplete,
      invoices: overview.invoices.records.map(({ accountExternalId, ...invoice }) => {
        const account = accounts.get(accountExternalId);
        return {
          ...invoice,
          organizationId: account?.organizationId ?? null,
          licenceAccountId: account?.id ?? null,
          externalUrl: `${url}/api/admin/billing/invoices/${encodeURIComponent(invoice.externalId)}/print`,
        };
      }),
    }),
  };
}
