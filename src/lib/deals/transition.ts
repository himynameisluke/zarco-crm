import { DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";

export const isClosed = (stage: DealStage) => stage === "won" || stage === "lost";

export type StageBefore = {
  stage: DealStage;
  closeDate: string | null;
  expectedCloseDate: string | null;
};

export type StageMove = {
  to: DealStage;
  /** The day it closed, or the expected date for an open deal. Undefined means nobody said. */
  closeDate?: string | null;
  lostReason?: string | null;
};

type StageValues = {
  stage: DealStage;
  closeDate: string | null;
  expectedCloseDate: string | null;
  lostReason: string | null;
};

/**
 * What a move to another stage does to a deal's dates and reason. `before` is
 * null for a new deal.
 *
 *  - Closing uses the date given, or today, and keeps the expected date safe.
 *  - Reopening puts the expected date back.
 *  - The reason lost only lives on a lost deal. The timeline keeps old ones.
 */
export function planStage(
  before: StageBefore | null,
  move: StageMove,
  today: string,
): { values: StageValues; error?: undefined } | { error: string } {
  const wasClosed = before ? isClosed(before.stage) : false;
  const expected = wasClosed ? (before?.expectedCloseDate ?? null) : (before?.closeDate ?? null);

  if (!isClosed(move.to)) {
    return {
      values: {
        stage: move.to,
        closeDate: move.closeDate !== undefined ? move.closeDate : expected,
        expectedCloseDate: null,
        lostReason: null,
      },
    };
  }
  const closeDate = move.closeDate || today;
  if (closeDate > today) {
    return { error: "The day it closed cannot be in the future. Use today, or the day it was agreed." };
  }
  return {
    values: {
      stage: move.to,
      closeDate,
      expectedCloseDate: expected,
      lostReason: move.to === "lost" ? move.lostReason?.trim() || null : null,
    },
  };
}

/** The timeline's title for a move. A new deal has no stage to move from. */
export function stageEntryTitle(from: DealStage | null, to: DealStage): string {
  return from
    ? `Moved from ${DEAL_STAGE_LABELS[from]} to ${DEAL_STAGE_LABELS[to]}`
    : `Added as ${DEAL_STAGE_LABELS[to]}`;
}
