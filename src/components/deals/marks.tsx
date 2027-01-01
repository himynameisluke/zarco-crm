import { Pill } from "@/components/kit/pill";
import type { Tone } from "@/components/kit/pill";
import { DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";
import type { DealHealth } from "@/lib/deals/health";

const STAGE_TONES: Record<DealStage, Tone> = {
  lead: "neutral",
  qualified: "info",
  proposal: "info",
  negotiation: "petal",
  won: "ok",
  lost: "neutral",
};

export function StagePill({ stage }: { stage: DealStage }) {
  return <Pill tone={STAGE_TONES[stage]}>{DEAL_STAGE_LABELS[stage]}</Pill>;
}

export const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** What is wrong with a deal, if anything. Renders nothing for a healthy one. */
export function DealMarks({ health }: { health: DealHealth }) {
  return (
    <>
      {health.overdue ? (
        <Pill tone="crit" title="Its expected close date has passed">
          Overdue
        </Pill>
      ) : null}
      {health.cold ? (
        <Pill tone="warn" title={`Nothing has happened for ${days(health.quietDays)}`}>
          Going cold
        </Pill>
      ) : null}
    </>
  );
}
