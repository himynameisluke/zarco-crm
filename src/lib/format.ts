/**
 * Money + date formatting helpers shared across the CRM UI.
 * British conventions throughout (£, DD MMM YYYY, en-GB locale).
 */

/**
 * Money. Pence are shown when there are any: £1,200 but £55.80. Rounding them
 * away made a quote's lines disagree with its total.
 */
export function formatMoney(pence: number | null | undefined, currency = "GBP") {
  if (pence == null) return "—";
  const digits = pence % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(pence / 100);
}

/** Money with pence always, for columns of figures that are added up. */
export function formatMoneyExact(pence: number | null | undefined, currency = "GBP") {
  if (pence == null) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(pence / 100);
}

export function formatDateShort(d: Date | string | null | undefined) {
  if (d == null) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  // UK time: on the server the default is UTC, which is yesterday for an hour
  // after midnight all summer.
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  });
}

/** "Thu 14 Jan, 09:30", in UK time. */
export function formatDateTime(d: Date | string | null | undefined) {
  if (d == null) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}

/**
 * How long ago, for dense rows: "11m", "3h", "2d", "3w". Past times only: for
 * something due, use dueLabel (src/lib/dates/business.ts). A future time or
 * anything over 8 weeks old is shown as a date.
 */
export function formatRelative(d: Date | string | null | undefined): string {
  if (d == null) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < -1) return formatDateShort(date);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks <= 8) return `${weeks}w`;
  return formatDateShort(date);
}

/** "just now", "5 min ago", "3 hours ago", "yesterday", "12 Mar". */
export function formatAgo(d: Date | string | null | undefined): string {
  if (d == null) return "never";
  const date = typeof d === "string" ? new Date(d) : d;
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return formatDateShort(date);
}

/** Pounds as people say them on a chart: £950, £12.5k, £1.2m. */
export function formatMoneyCompact(pence: number | null | undefined, currency = "GBP"): string {
  if (pence == null) return "—";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    notation: "compact",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })
    .format(pence / 100)
    .replace("K", "k")
    .replace("M", "m");
}

export function daysSince(d: Date | string | null | undefined): number | null {
  if (d == null) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
}

/** The first character, whole. An emoji is two units long, and half of one breaks the page. */
export const firstCharacter = (text: string): string => [...text.trim()][0]?.toUpperCase() ?? "";

export function getInitials(...parts: Array<string | null | undefined>): string {
  const tokens = parts
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .map(firstCharacter);
  if (tokens.length === 0) return "·";
  return tokens.slice(0, 2).join("");
}
