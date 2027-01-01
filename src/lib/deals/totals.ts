import { formatMoney } from "@/lib/format";

/** An amount per currency. Pounds and euros are never added together. */
export type Totals = { currency: string; pence: number }[];

/** Adds up amounts, keeping each currency apart. Pounds come first. */
export function addUp(amounts: Iterable<{ currency: string; pence: number }>): Totals {
  const sums = new Map<string, number>();
  for (const { currency, pence } of amounts) sums.set(currency, (sums.get(currency) ?? 0) + pence);
  return [...sums]
    .filter(([, pence]) => pence !== 0)
    .map(([currency, pence]) => ({ currency, pence }))
    .sort((a, b) => Number(b.currency === "GBP") - Number(a.currency === "GBP") || a.currency.localeCompare(b.currency));
}

/** "£12,500", or "£12,500 + €3,000" when there is more than one currency. */
export function formatTotals(totals: Totals): string {
  return totals.length ? totals.map((t) => formatMoney(t.pence, t.currency)).join(" + ") : formatMoney(0);
}

/** Pence as a money box takes it: "12500" or "12500.50". */
export function moneyInput(pence: number | null): string {
  return pence === null ? "" : (pence / 100).toFixed(pence % 100 === 0 ? 0 : 2);
}
