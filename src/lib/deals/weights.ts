import type { DealStage } from "@/app/(app)/deals/schema";

/** How likely a deal at each stage is to be won, unless somebody has said otherwise. */
export const STAGE_WEIGHTS: Record<DealStage, number> = {
  lead: 0.1,
  qualified: 0.25,
  proposal: 0.5,
  negotiation: 0.75,
  won: 1,
  lost: 0,
};

type Weighable = { stage: DealStage; valuePence: number | null; probability: number | null };

/** A deal's chance of being won, 0 to 1. Won and lost deals are certain either way. */
export function dealWeight({ stage, probability }: Pick<Weighable, "stage" | "probability">): number {
  if (stage === "won" || stage === "lost" || probability === null) return STAGE_WEIGHTS[stage];
  return Math.min(Math.max(probability, 0), 100) / 100;
}

/** What a deal adds to a forecast. Every weighted total is a sum of these. */
export function weightedPence(deal: Weighable): number {
  return Math.round((deal.valuePence ?? 0) * dealWeight(deal));
}
