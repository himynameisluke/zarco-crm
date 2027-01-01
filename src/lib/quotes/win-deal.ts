import "server-only";

import { changeDealStageIn } from "@/lib/deals/stage";

import type { Quote, Tx } from "./writes";

/**
 * Moves a quote's deal to Won when the client accepts it. Nobody in the CRM did
 * it, so the timeline entry is the system's. Returns whether the deal moved.
 */
export async function winDeal(tx: Tx, quote: Quote): Promise<boolean> {
  const result = await changeDealStageIn(tx, {
    workspaceId: quote.workspaceId,
    dealId: quote.dealId,
    userId: null,
    move: { to: "won" },
    note: `The client accepted quote ${quote.quoteNumber}.`,
  });
  return result.ok && result.from !== "won";
}
