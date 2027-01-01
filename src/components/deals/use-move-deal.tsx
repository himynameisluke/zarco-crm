"use client";

import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { moveDeal } from "@/app/(app)/deals/actions";
import { DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";
import { businessDateString } from "@/lib/dates/business";
import type { BoardMove } from "@/lib/deals/board";
import { isClosed } from "@/lib/deals/transition";

import { CloseDialog, type CloseDetails } from "./close-dialog";

export type Movable = { id: string; name: string; stage: DealStage; valuePence: number | null; closeDate: string | null };

/**
 * Moves a deal to another stage from anywhere on the page: asks for what a win
 * or a loss needs, saves it, and says so if it did not save. `onMove` runs
 * inside the transition, so optimistic state set there goes back by itself
 * when the save fails.
 */
export function useMoveDeal({ onMove }: { onMove?: (move: BoardMove) => void } = {}): {
  move: (deal: Movable, to: DealStage) => void;
  pending: boolean;
  dialog: ReactNode;
} {
  const [closing, setClosing] = useState<{ deal: Movable; to: "won" | "lost" } | null>(null);
  const [pending, startTransition] = useTransition();

  function save(deal: Movable, to: DealStage, details?: CloseDetails) {
    startTransition(async () => {
      onMove?.({
        id: deal.id,
        to,
        closeDate: details?.closeDate ?? (isClosed(deal.stage) ? null : deal.closeDate),
      });
      const result = await moveDeal(deal.id, { from: deal.stage, to, ...details }).catch(() => ({
        error: `${deal.name} was not moved. Check your connection and try again.`,
      }));
      if (result.error) toast.error(result.error);
      else if (to === "won") toast.success(`${deal.name} is won. Well done.`);
      else toast.success(`${deal.name} moved to ${DEAL_STAGE_LABELS[to]}`);
    });
  }

  return {
    pending,
    move(deal, to) {
      if (to === deal.stage) return;
      if (to === "won" || to === "lost") setClosing({ deal, to });
      else save(deal, to);
    },
    dialog: closing ? (
      <CloseDialog
        subject={closing.deal.name}
        to={closing.to}
        askValue={closing.deal.valuePence === null}
        onCancel={() => setClosing(null)}
        onConfirm={(details) => {
          setClosing(null);
          save(closing.deal, closing.to, { ...details, closeDate: details.closeDate || businessDateString() });
        }}
      />
    ) : null,
  };
}
