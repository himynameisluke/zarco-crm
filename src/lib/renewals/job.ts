import "server-only";
import { and, desc, eq, lt, sql } from "drizzle-orm";

import { contractStatus, PER_PERIOD } from "@/app/(app)/renewals/schema";
import { audit } from "@/lib/audit";
import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { auditLog, contracts, deals, organizations } from "@/lib/db/schema";
import { isClosed } from "@/lib/deals/transition";
import { formatDateShort, formatMoney } from "@/lib/format";
import type { Job } from "@/lib/jobs/types";
import type { JobEvent } from "@/lib/notifications/events";
import { tell } from "@/lib/notifications/tell";
import { getAgreements } from "@/lib/reports/recurring";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { rollForward } from "./dates";
import { endedMessage, mayLapse, noticeDue, noticeMessage } from "./rules";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Contract = typeof contracts.$inferSelect;

export const renewalsJob: Job = {
  name: "renewals",
  description: "Warns about contracts that are ending, renews the ones that renew by themselves, and closes the ones nobody renewed.",
  // Everything in it goes by the date, so running often only means it happens soon after midnight.
  everyMinutes: 60,
  async run({ hasTime }) {
    const counts = { renewed: 0, lapsed: 0, endingSoon: 0, failed: 0 };
    const rows = await db.execute<{ id: string }>(sql`
      select workspace_id as id from contracts where status = 'active'
      union select workspace_id from licence_accounts where removed_at is null`);
    for (const { id } of rows) {
      if (!hasTime()) break;
      try {
        const result = await runRenewals(id);
        counts.renewed += result.renewed;
        counts.lapsed += result.lapsed;
        counts.endingSoon += result.endingSoon;
      } catch (error) {
        counts.failed += 1;
        console.error("renewals job failed", id, error);
      }
    }
    return counts;
  },
};

const about = (c: Pick<Contract, "id" | "organizationId" | "ownerId">) => ({
  kind: "renewal_due" as const,
  href: `/renewals/${c.id}`,
  organizationId: c.organizationId,
  ownerId: c.ownerId,
  metadata: { contractId: c.id },
});

/** One workspace, for one day. Safe to run again: each step looks at the row again before it acts. */
export async function runRenewals(workspaceId: string, today = businessDateString()) {
  const [members, settings] = await Promise.all([getWorkspaceMembers(workspaceId), getWorkspaceSettings(workspaceId)]);
  const say = (tx: Tx, events: JobEvent[]) =>
    tell(tx, {
      workspaceId,
      memberIds: members.map((m) => m.id),
      events,
      summary: { title: (n) => `${n} contracts need a look`, href: "/renewals", key: `renewals:${new Date().toISOString()}` },
    });

  const ended = await db
    .select({ id: contracts.id })
    .from(contracts)
    .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.status, "active"), lt(contracts.endDate, today)));
  let renewed = 0;
  let lapsed = 0;
  const endedEvents: JobEvent[] = [];
  for (const { id } of ended) {
    await db.transaction(async (tx) => {
      const [contract] = await tx
        .select()
        .from(contracts)
        .where(and(eq(contracts.id, id), eq(contracts.status, "active"), lt(contracts.endDate, today)))
        .for("update");
      if (!contract) return;
      if (contract.autoRenew && contract.billingPeriod !== "one_off") {
        await say(tx, [await roll(tx, contract, today)]);
        renewed += 1;
        return;
      }
      const result = await close(tx, contract, today);
      if (result.lapsed) {
        lapsed += 1;
        await say(tx, result.events);
      } else {
        endedEvents.push(...result.events);
      }
    });
  }

  const warnings = await warningsFor(workspaceId, settings.renewalNoticeDays, today);
  await db.transaction((tx) => say(tx, [...endedEvents, ...warnings]));
  // Only after people have been told does the two weeks before a contract lapses begin.
  for (const event of endedEvents) await recordTold(workspaceId, event);
  return { renewed, lapsed, endingSoon: warnings.length };
}

/** Moves a contract on to the term that covers today. The term it leaves behind is kept in its history. */
async function roll(tx: Tx, contract: Contract, today: string): Promise<JobEvent> {
  const next = rollForward({ start: contract.startDate, end: contract.endDate }, today);
  await tx
    .update(contracts)
    // A renewal deal was about the term that has ended.
    .set({ startDate: next.start, endDate: next.end, renewalDealId: null, updatedAt: new Date() })
    .where(eq(contracts.id, contract.id));
  await audit(
    {
      workspaceId: contract.workspaceId,
      via: "job",
      action: "contract.renewed",
      entityType: "contract",
      entityId: contract.id,
      summary: `${contract.name} renewed by itself until ${formatDateShort(next.end)}`,
      before: contract,
    },
    tx,
  );
  const price = contract.valuePence
    ? ` at ${formatMoney(contract.valuePence, contract.currency)} ${PER_PERIOD[contract.billingPeriod]}`
    : "";
  return {
    ...about(contract),
    key: `contract-renewed:${contract.id}:${next.end}`,
    title: `${contract.name} renewed by itself`,
    body: `It now runs from ${formatDateShort(next.start)} to ${formatDateShort(next.end)}${price}.`,
    only: "timeline",
  };
}

const CONTRACT_ENDED = "contract.ended";

/** A contract that ended and does not renew itself: tell people first, and only later let it lapse. */
async function close(tx: Tx, contract: Contract, today: string): Promise<{ lapsed: boolean; events: JobEvent[] }> {
  const oneOff = contract.billingPeriod === "one_off";
  if (!oneOff) {
    const [[told], [deal]] = await Promise.all([
      tx
        .select({ at: auditLog.createdAt })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.workspaceId, contract.workspaceId),
            eq(auditLog.entityId, contract.id),
            eq(auditLog.action, CONTRACT_ENDED),
            sql`${auditLog.before}->>'endDate' = ${contract.endDate}`,
          ),
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(1),
      contract.renewalDealId
        ? tx
            .select({ stage: deals.stage, since: deals.stageChangedAt })
            .from(deals)
            .where(and(eq(deals.id, contract.renewalDealId), eq(deals.workspaceId, contract.workspaceId)))
            .limit(1)
        : Promise.resolve([]),
    ]);
    // That its renewal deal was won or lost is news to people who were told
    // before then. What is left to do has changed, and they get their two weeks
    // from hearing so.
    const closed = deal && isClosed(deal.stage) ? deal.since : null;
    const toldOn = told && (!closed || told.at >= closed) ? businessDateString(told.at) : null;
    if (!toldOn) {
      return {
        lapsed: false,
        events: [
          {
            ...about(contract),
            key: `contract-ended:${contract.id}:${contract.endDate}${closed ? `:closed:${closed.toISOString()}` : ""}`,
            title: deal?.stage === "won" ? `${contract.name} has ended and needs renewing` : `${contract.name} has ended`,
            body: endedMessage(contract.endDate, deal?.stage ?? null, today),
            metadata: { contractId: contract.id, endDate: contract.endDate },
          },
        ],
      };
    }
    if (!mayLapse({ toldOn, renewalDealStage: deal?.stage ?? null, today })) return { lapsed: false, events: [] };
  }

  const now = new Date();
  await tx
    .update(contracts)
    .set({ status: "lapsed", statusChangedAt: now, updatedAt: now })
    .where(eq(contracts.id, contract.id));
  const word = contractStatus({ status: "lapsed", billingPeriod: contract.billingPeriod }).label.toLowerCase();
  return {
    lapsed: true,
    events: [
      {
        ...about(contract),
        key: `contract-lapsed:${contract.id}:${contract.endDate}`,
        title: oneOff ? `${contract.name} has finished` : `${contract.name} has lapsed`,
        body: oneOff
          ? `It ran until ${formatDateShort(contract.endDate)} and is now marked as ${word}.`
          : `It ended on ${formatDateShort(contract.endDate)} and nobody renewed it here. You can still renew it.`,
      },
    ],
  };
}

async function recordTold(workspaceId: string, event: JobEvent) {
  await audit({
    workspaceId,
    via: "job",
    action: CONTRACT_ENDED,
    entityType: "contract",
    entityId: event.metadata?.contractId as string,
    summary: event.title,
    before: { endDate: event.metadata?.endDate },
  });
}

/** Contracts and yearly licences that end soon. Each is said twice at most: the key holds the date and which warning it is. */
async function warningsFor(workspaceId: string, noticeDays: number, today: string): Promise<JobEvent[]> {
  const [agreements, companies, renewalDeals] = await Promise.all([
    getAgreements(workspaceId, today),
    db
      .select({ id: organizations.id, ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.workspaceId, workspaceId)),
    db
      .select({ contractId: contracts.id, stage: deals.stage })
      .from(contracts)
      .innerJoin(deals, eq(deals.id, contracts.renewalDealId))
      .where(and(eq(contracts.workspaceId, workspaceId), eq(deals.workspaceId, workspaceId))),
  ]);
  const owners = new Map(companies.map((o) => [o.id, o.ownerId]));
  const stages = new Map(renewalDeals.map((d) => [d.contractId, d.stage]));
  return agreements.flatMap((a): JobEvent[] => {
    const on = formatDateShort(a.endsOn);
    if (a.kind === "contract") {
      const { contract } = a;
      const which = a.standing === "one-off" ? null : noticeDue(contract, noticeDays, today);
      if (!which) return [];
      const title = contract.autoRenew ? `${contract.name} renews by itself on ${on}` : `${contract.name} ends on ${on}`;
      const body = noticeMessage(contract.autoRenew, stages.get(contract.id) ?? null);
      return [{ ...about(contract), key: `renewal-notice:${contract.id}:${contract.endDate}:${which}`, title, body, only: "bell" }];
    }
    const { licence } = a;
    // A monthly licence renews itself. Nobody has to do anything.
    if (licence.interval === "monthly" || a.standing !== "counted") return [];
    const start = businessDateString(new Date(licence.periodStart));
    const which = noticeDue({ startDate: start, endDate: a.endsOn, autoRenew: false }, noticeDays, today);
    if (!which) return [];
    return [
      {
        key: `renewal-notice:licence:${licence.accountId}:${licence.plan}:${a.endsOn}:${which}`,
        kind: "renewal_due",
        title: `${licence.accountName}'s licence runs until ${on}`,
        body: `${licence.plan}, ${formatMoney(a.yearlyPence)} a year.`,
        href: `/licences/${licence.accountId}`,
        organizationId: licence.organizationId,
        ownerId: licence.organizationId ? (owners.get(licence.organizationId) ?? null) : null,
        only: "bell",
      },
    ];
  });
}
