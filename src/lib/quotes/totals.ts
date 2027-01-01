/**
 * What a quote adds up to, in whole pence. The form, the web and MCP writes,
 * the client's page and the PDF all use this, so they cannot disagree.
 *
 * Each line is rounded to the penny, the subtotal is the sum of those rounded
 * lines, and VAT is rounded once, on the subtotal. Halves round up. The sums
 * use whole numbers throughout: 1.5 × 35p is 53p here, where floating point
 * makes some such halves come out a penny short.
 */

/** Quantity has at most 2 decimals, as stored. Postgres returns it as text. */
export type PricedLine = { quantity: number | string; unitPricePence: number };

export type Totals = { subtotalPence: number; taxPence: number; totalPence: number };

const multiplyRounded = (a: number, b: number, dividedBy: number) =>
  Number((BigInt(a) * BigInt(b) + BigInt(dividedBy / 2)) / BigInt(dividedBy));

export function lineTotalPence({ quantity, unitPricePence }: PricedLine): number {
  const hundredths = Math.round(Number(quantity) * 100);
  return multiplyRounded(hundredths, unitPricePence, 100);
}

/** `taxRate` is a fraction with at most 4 decimals: 0.2 is 20%. */
export function taxPence(subtotalPence: number, taxRate: number | string): number {
  const tenThousandths = Math.round(Number(taxRate) * 10_000);
  return multiplyRounded(subtotalPence, tenThousandths, 10_000);
}

export function quoteTotals(lines: PricedLine[], taxRate: number | string): Totals {
  const subtotalPence = lines.reduce((sum, line) => sum + lineTotalPence(line), 0);
  const tax = taxPence(subtotalPence, taxRate);
  return { subtotalPence, taxPence: tax, totalPence: subtotalPence + tax };
}

/** A tax rate as people say it: 0.07 is 7, not 7.000000000000001. */
export function ratePercent(taxRate: number | string): number {
  return Math.round(Number(taxRate) * 10_000) / 100;
}

/** "VAT at 20%", or "No VAT". */
export function vatLabel(taxRate: number | string): string {
  const percent = ratePercent(taxRate);
  return percent === 0 ? "No VAT" : `VAT at ${percent}%`;
}

/** "3.00" as 3, "1.50" as 1.5. */
export function formatQuantity(quantity: number | string): string {
  return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(Number(quantity));
}
