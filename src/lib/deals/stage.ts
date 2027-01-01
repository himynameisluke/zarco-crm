import "server-only";
import { and, eq } from "drizzle-orm";

import type { DealStage } from "@/app/(app)/deals/schema";
import { becomeCustomer } from "@/lib/crm/customers";
import { businessDateString } from "@/lib/dates/business";
import { formatDay } from "@/lib/dates/calendar";
import { db } from "@/lib/db";
import { activities, deals } from "@/lib/db/schema";
import { formatMoney } from "@/lib/format";
import { unchangedSince } from "@/lib/forms";
import { notify } from "@/lib/notifications/notify";

import { isClosed, planStage, stageEntryTitle, type StageMove } from "./transition";

// The only code that sets deals.stage. The website and the MCP server both come
// through here, so a move always dates the close, keeps the expected date, and
// writes the timeline entry that the reports are worked out from.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Deal = typeof deals.$inferSelect;
/** Columns to save along with the move. Stage and its dates are worked out here instead. */
type OtherColumns = Partial<
  Omit<typeof deals.$inferInsert, "id" | "workspaceId" | "stage" | "closeDate" | "expectedCloseDate" | "lostReason">
>;
/** `userId` is null when nobody in the CRM did it, such as a client accepting a quote. */
type Actor = { userId: string | null; source?: "system" | "mcp" };

export type StageResult =
  | { ok: true; deal: Deal; from: DealStage }
  /**
   * `gone`: deleted. `moved`: a colleague got there first. `stale`: edited since
   * it was opened. `valued`: somebody has put a value on it since.
   */
  | { ok: false; problem: "gone" | "moved" | "stale" | "valued"; stage?: DealStage }
  | { ok: false; problem: "invalid"; message: string };

/** What follows, in the same save, from a deal being put at a stage: its timeline entry, and a win makes a customer. */
async function afterMove(tx: Tx, deal: Deal, from: DealStage | null, by: Actor & { note?: string }) {
  await logMove(tx, deal, from, by);
  if (deal.stage === "won") {
    await becomeCustomer(tx, deal.workspaceId, { organizationId: deal.organizationId, contactId: deal.primaryContactId });
  }
}

async function logMove(
  tx: Tx,
  deal: Deal,
  from: DealStage | null,
  { userId, source = "system", note }: Actor & { note?: string },
) {
  const closed = isClosed(deal.stage) && deal.closeDate ? `Closed on ${formatDay(deal.closeDate)}.` : null;
  const reason = deal.lostReason ? `Reason: ${deal.lostReason}` : (note ?? null);
  await tx.insert(activities).values({
    workspaceId: deal.workspaceId,
    type: "status_change",
    source,
    subjectType: "deal",
    subjectId: deal.id,
    subject: stageEntryTitle(from, deal.stage),
    body: [closed, reason].filter(Boolean).join("\n") || null,
    metadata: {
      fromStage: from,
      toStage: deal.stage,
      closeDate: deal.closeDate,
      reason: deal.lostReason ?? undefined,
    },
    createdBy: userId,
  });
}

/** The entry for the move says when a deal closed and why. When either is put right afterwards, this says so. */
async function logCorrection(tx: Tx, before: Deal, deal: Deal, { userId, source = "system" }: Actor) {
  if (!isClosed(deal.stage)) return;
  const changes = [
    deal.closeDate !== before.closeDate && deal.closeDate
      ? `Closed on ${formatDay(deal.closeDate)}${before.closeDate ? `, not ${formatDay(before.closeDate)}` : ""}.`
      : null,
    deal.lostReason !== before.lostReason
      ? `Reason: ${deal.lostReason ?? "none"}${before.lostReason ? `. It was: ${before.lostReason}` : ""}`
      : null,
  ].filter((c) => c !== null);
  if (changes.length === 0) return;
  await tx.insert(activities).values({
    workspaceId: deal.workspaceId,
    type: "note",
    source,
    subjectType: "deal",
    subjectId: deal.id,
    subject: `Corrected how it was ${deal.stage}`,
    body: changes.join("\n"),
    createdBy: userId,
  });
}

/** Tells everybody else about a win. */
export async function announceWin(deal: Deal, userId: string | null) {
  await notify({
    workspaceId: deal.workspaceId,
    exceptUserId: userId,
    kind: "deal_won",
    title: `Won: ${deal.name}`,
    body: deal.valuePence ? formatMoney(deal.valuePence, deal.currency) : null,
    href: `/deals/${deal.id}`,
  });
}

/** Adds a deal at any stage, already won or lost included. */
export async function createDealRecord(
  args: Actor & { workspaceId: string; move: StageMove; values: OtherColumns & { name: string } },
): Promise<{ ok: true; deal: Deal } | { ok: false; message: string }> {
  const plan = planStage(null, args.move, businessDateString());
  if (plan.error !== undefined) return { ok: false, message: plan.error };
  const deal = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(deals)
      .values({ ...args.values, ...plan.values, workspaceId: args.workspaceId })
      .returning();
    if (isClosed(created.stage)) await afterMove(tx, created, null, args);
    return created;
  });
  if (deal.stage === "won") await announceWin(deal, args.userId);
  return { ok: true, deal };
}

type ChangeStageArgs = Actor & {
  workspaceId: string;
  dealId: string;
  from?: DealStage;
  version?: string | null;
  move: StageMove;
  set?: OtherColumns;
  /**
   * A value for a deal that has none. What somebody else put there always
   * stays: with `orStop` nothing is saved, and without it only the move is.
   */
  valueIfEmpty?: { pence: number; currency?: string; orStop?: boolean };
  /** Why, for the timeline, when it is not a reason lost. */
  note?: string;
};

/**
 * Moves a deal to another stage. Pass `from`, the stage the person was looking
 * at, so that it does not undo a move somebody else has just made, even to the
 * same stage: two people can win a deal with different dates and amounts. Or
 * pass `version` from an edit form. Moving a deal to the stage it is already at
 * only saves `set` and any close date or reason given.
 */
export async function changeDealStage({
  announce = true,
  ...args
}: ChangeStageArgs & {
  /** Off when many deals are moved at once: nobody wants forty notifications. */
  announce?: boolean;
}): Promise<StageResult> {
  const result = await db.transaction((tx) => changeDealStageIn(tx, args));
  if (announce && result.ok && result.from !== "won" && result.deal.stage === "won") {
    await announceWin(result.deal, args.userId);
  }
  return result;
}

/** The same, as part of something bigger. Tells nobody: the caller does, once it has all been saved. */
export async function changeDealStageIn(tx: Tx, args: ChangeStageArgs): Promise<StageResult> {
  const { workspaceId, dealId, move } = args;
  const mine = and(eq(deals.id, dealId), eq(deals.workspaceId, workspaceId));
  const [before] = await tx.select().from(deals).where(mine).for("update");
  if (!before) return { ok: false, problem: "gone" };
  const moving = before.stage !== move.to;
  if (args.from && args.from !== before.stage) {
    return { ok: false, problem: "moved", stage: before.stage };
  }
  const { valueIfEmpty: value } = args;
  if (value?.orStop && before.valuePence !== null) return { ok: false, problem: "valued" };

  const now = new Date();
  let values: Partial<typeof deals.$inferInsert> = {
    ...args.set,
    ...(value && before.valuePence === null ? { valuePence: value.pence, currency: value.currency ?? before.currency } : {}),
    updatedAt: now,
  };
  if (moving) {
    const plan = planStage(before, move, businessDateString(now));
    if (plan.error !== undefined) return { ok: false, problem: "invalid", message: plan.error };
    values = { ...values, ...plan.values, stageChangedAt: now, lastActivityAt: now };
  } else {
    const { closeDate, lostReason } = move;
    if (isClosed(move.to) && closeDate && closeDate > businessDateString(now)) {
      return { ok: false, problem: "invalid", message: "The day it closed cannot be in the future" };
    }
    // A closed deal always has the day it closed, or it drops out of every report.
    if (closeDate !== undefined && (closeDate || !isClosed(move.to))) values.closeDate = closeDate;
    if (lostReason !== undefined && move.to === "lost") values.lostReason = lostReason?.trim() || null;
  }

  const [deal] = await tx
    .update(deals)
    .set(values)
    .where(and(mine, unchangedSince(deals.updatedAt, args.version)))
    .returning();
  if (!deal) return { ok: false, problem: "stale" };
  if (moving) await afterMove(tx, deal, before.stage, args);
  else await logCorrection(tx, before, deal, args);
  return { ok: true, deal, from: before.stage };
}
