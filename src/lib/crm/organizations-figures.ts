import { formatMoney } from "@/lib/format";

/** Pence by currency. Pounds and euros are never added together. */
export type CurrencyTotals = Record<string, number>;

/** "£31,000", or "£31,000 + €5,000". Null when there is nothing to show. */
export function formatTotals(totals: CurrencyTotals | null | undefined): string | null {
  const parts = Object.entries(totals ?? {})
    .filter(([, pence]) => pence !== 0)
    .sort(([a], [b]) => Number(b === "GBP") - Number(a === "GBP") || a.localeCompare(b));
  return parts.length ? parts.map(([currency, pence]) => formatMoney(pence, currency)).join(" + ") : null;
}
