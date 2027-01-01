import { addUp, type Totals } from "@/lib/deals/totals";

import type { QuoteStatus } from "./status";

// What the client has agreed to on a deal, next to what the deal says. Pure, so
// the deal's page, the button on it and the owner's notification agree.

type OnDeal = { id: string; status: QuoteStatus; subtotalPence: number; currency: string; revisionOfId: string | null };
type DealValue = { valuePence: number | null; currency: string };

/** A deal's accepted quotes, before VAT, as a deal's value is. One that an accepted revision replaced is left out. */
export function acceptedTotals(quotes: OnDeal[]): Totals {
  const accepted = quotes.filter((q) => q.status === "accepted");
  const replaced = new Set(accepted.map((q) => q.revisionOfId));
  return addUp(accepted.filter((q) => !replaced.has(q.id)).map((q) => ({ currency: q.currency, pence: q.subtotalPence })));
}

/**
 * What was accepted, when the deal says something else, or null. Nothing
 * changes a value that somebody typed: they are shown this and can take it
 * with one button. Quotes in two currencies cannot be one value, so there
 * `use` is null.
 */
export function acceptedInstead(
  deal: DealValue,
  quotes: OnDeal[],
): { totals: Totals; use: { pence: number; currency: string } | null } | null {
  const totals = acceptedTotals(quotes);
  if (totals.length === 0) return null;
  const use = totals.length === 1 ? totals[0] : null;
  if (use && use.pence === deal.valuePence && use.currency === deal.currency) return null;
  return { totals, use };
}
