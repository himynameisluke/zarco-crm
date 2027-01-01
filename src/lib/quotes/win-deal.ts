import "server-only";
import { and, eq } from "drizzle-orm";

import { deals } from "@/lib/db/schema";
import { changeDealStageIn } from "@/lib/deals/stage";

import type { Quote, Tx } from "./writes";

/**
 * Moves a quote's deal to Won when the client accepts it. Nobody in the CRM did
 * it, so the timeline entry is the system's. A deal nobody had put a value on
 * takes the quote's, before VAT. Returns whether the deal moved.
 */
export async function winDeal(tx: Tx, quote: Quote): Promise<boolean> {
  const [deal] = await tx
    .select({ valuePence: deals.valuePence })
    .from(deals)
    .where(and(eq(deals.id, quote.dealId), eq(deals.workspaceId, quote.workspaceId)))
    .for("update");
  const result = await changeDealStageIn(tx, {
    workspaceId: quote.workspaceId,
    dealId: quote.dealId,
    userId: null,
    move: { to: "won" },
    set: deal?.valuePence === null ? { valuePence: quote.subtotalPence, currency: quote.currency } : undefined,
    note: `The client accepted quote ${quote.quoteNumber}.`,
  });
  return result.ok && result.from !== "won";
}
