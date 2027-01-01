import "server-only";
import { and, eq } from "drizzle-orm";

import { quotes } from "@/lib/db/schema";
import { changeDealStageIn } from "@/lib/deals/stage";
import { formatMoneyExact } from "@/lib/format";

import { acceptedInstead } from "./accepted";
import type { Quote, Tx } from "./writes";

/**
 * Moves a quote's deal to Won when the client accepts it. Nobody in the CRM did
 * it, so the timeline entry is the system's. A deal nobody had put a value on
 * takes the quote's, before VAT. Returns whether the deal moved, and what was
 * accepted if the deal says something else.
 */
export async function winDeal(
  tx: Tx,
  quote: Quote,
): Promise<{ won: boolean; differs: { dealSays: string; accepted: string } | null }> {
  const result = await changeDealStageIn(tx, {
    workspaceId: quote.workspaceId,
    dealId: quote.dealId,
    userId: null,
    move: { to: "won" },
    valueIfEmpty: { pence: quote.subtotalPence, currency: quote.currency },
    note: `The client accepted quote ${quote.quoteNumber}.`,
  });
  if (!result.ok) return { won: false, differs: null };
  const { deal, from } = result;
  const onDeal = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.dealId, deal.id), eq(quotes.workspaceId, quote.workspaceId)));
  const instead = acceptedInstead(deal, onDeal);
  const exact = (amount: { pence: number; currency: string }) => formatMoneyExact(amount.pence, amount.currency);
  return {
    won: from !== "won",
    differs: instead && {
      dealSays: exact({ pence: deal.valuePence ?? 0, currency: deal.currency }),
      accepted: instead.totals.map(exact).join(" and "),
    },
  };
}
