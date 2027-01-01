import type { DealStage } from "@/app/(app)/deals/schema";
import { businessDateString } from "@/lib/dates/business";
import { daysBetween } from "@/lib/dates/calendar";

import { isClosed } from "./transition";

type DealSigns = {
  stage: DealStage;
  closeDate: string | null;
  nextStep: string | null;
  nextStepDate: string | null;
  /** The last thing that happened on the deal, moving stage included. */
  lastTouchAt: Date;
  stageChangedAt: Date;
};

export type DealHealth = {
  /** Open, with an expected close date that has passed. */
  overdue: boolean;
  /** Open, and nothing has happened for the workspace's `staleDealDays`. */
  cold: boolean;
  noNextStep: boolean;
  /** The next step is due today or late. */
  stepDue: boolean;
  quietDays: number;
  daysInStage: number;
};

/**
 * What a deal needs, worked out once for the board, the lists, Home and the
 * counts that link to them. Nothing needs doing on a closed deal. Days are UK
 * calendar days: something done last night was "yesterday".
 */
export function dealHealth(deal: DealSigns, now: Date, staleDays: number): DealHealth {
  const today = businessDateString(now);
  const since = (date: Date) => Math.max(0, daysBetween(businessDateString(date), today));
  const open = !isClosed(deal.stage);
  const quietDays = since(deal.lastTouchAt);
  return {
    overdue: open && deal.closeDate !== null && deal.closeDate < today,
    cold: open && quietDays >= staleDays,
    noNextStep: open && !deal.nextStep?.trim(),
    stepDue: open && Boolean(deal.nextStep?.trim()) && deal.nextStepDate !== null && deal.nextStepDate <= today,
    quietDays,
    daysInStage: since(deal.stageChangedAt),
  };
}

export const needsAttention = (h: DealHealth) => h.overdue || h.cold || h.noNextStep || h.stepDue;

/** The latest of a deal's dates. Adding it or moving it counts as something happening. */
export function lastTouch(createdAt: Date, ...others: (Date | null)[]): Date {
  return others.reduce<Date>((latest, d) => (d && d > latest ? d : latest), createdAt);
}
