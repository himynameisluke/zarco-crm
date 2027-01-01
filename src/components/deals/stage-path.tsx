"use client";

import { useOptimistic } from "react";
import { Check, X } from "lucide-react";

import { DEAL_STAGES, DEAL_STAGE_LABELS } from "@/app/(app)/deals/schema";
import { isClosed } from "@/lib/deals/transition";
import { cn } from "@/lib/utils";

import { useMoveDeal, type Movable } from "./use-move-deal";

/** The stages in order, to click along. Won and Lost ask for what they need first. */
export function StagePath({ deal }: { deal: Movable }) {
  const [stage, showStage] = useOptimistic(deal.stage);
  const { move, pending, dialog } = useMoveDeal({ onMove: ({ to }) => showStage(to) });
  const current = DEAL_STAGES.indexOf(stage);
  return (
    <>
      {/* By its own width, not the window's: the page beside it takes a third of that. */}
      <div className="@container">
        <ol aria-label="Stage" aria-busy={pending} className="grid grid-cols-3 gap-1.5 @2xl:grid-cols-6">
          {DEAL_STAGES.map((s, i) => {
            const here = s === stage;
            const passed = !isClosed(s) && i < current && stage !== "lost";
            return (
              <li key={s}>
                <button
                  type="button"
                  aria-current={here ? "step" : undefined}
                  disabled={pending}
                  onClick={() => move(deal, s)}
                  className={cn(
                    "flex h-10 w-full items-center justify-center gap-1.5 rounded-md border px-2 text-[13px] font-semibold",
                    !here && !passed && "border-line bg-surface text-ink-3 hover:bg-sunken hover:text-ink",
                    passed && "border-transparent bg-link-soft text-link hover:bg-sunken",
                    here && !isClosed(s) && "border-link bg-link text-surface",
                    here && s === "won" && "border-ok-text bg-ok-text text-surface",
                    here && s === "lost" && "border-ink-3 bg-ink-3 text-surface",
                  )}
                >
                  {s === "lost" && here ? <X size={14} aria-hidden /> : null}
                  {passed || (s === "won" && here) ? <Check size={14} aria-hidden /> : null}
                  {DEAL_STAGE_LABELS[s]}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      {dialog}
    </>
  );
}
