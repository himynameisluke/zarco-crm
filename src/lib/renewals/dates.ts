// Dates of contracts, as YYYY-MM-DD text. Pure calendar arithmetic: no time of
// day and no time zone, so nothing here can be an hour or a day out.

type Day = { year: number; month: number; day: number };

const parse = (date: string): Day => {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month, day };
};
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const isMonthEnd = ({ year, month, day }: Day) => day === daysInMonth(year, month);

export const addDays = (date: string, days: number) => format(Date.parse(date) + days * 86_400_000);

/** The same day some months on, or the last day of that month if it is shorter. `day` can be 31 for "the last day". */
function monthsOn(from: Day, months: number, day: number): string {
  const index = from.year * 12 + (from.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return format(Date.UTC(year, month - 1, Math.min(day, daysInMonth(year, month))));
}

export const addMonths = (date: string, months: number) => monthsOn(parse(date), months, parse(date).day);

type Term = { start: string; end: string };

/**
 * The term in whole months, if it is one, and the day of the month it turns on.
 *
 * The day comes from whichever end is later in its month: from 31 January to
 * 28 February is a month that turns on the 31st, so the next one ends on 31
 * March and not on the 28th. A term that starts and ends on the last day of a
 * month always does.
 */
function wholeMonths(start: string, end: string): { months: number; day: number } | null {
  const from = parse(start);
  const to = parse(end);
  const months = (to.year - from.year) * 12 + (to.month - from.month);
  if (months < 1) return null;
  const day = isMonthEnd(from) && isMonthEnd(to) ? 31 : Math.max(from.day, to.day);
  return monthsOn(from, 0, day) === start && monthsOn(from, months, day) === end ? { months, day } : null;
}

/**
 * The next term of the same length, starting where this one stops. People write
 * a year as "1 Jan to 1 Jan" and as "1 Jan to 31 Dec"; both keep their style.
 */
export function nextTerm({ start, end }: Term): Term {
  const exact = wholeMonths(start, end);
  if (exact) return { start: end, end: monthsOn(parse(end), exact.months, exact.day) };

  const dayAfter = addDays(end, 1);
  const inclusive = wholeMonths(start, dayAfter);
  if (inclusive) {
    return { start: dayAfter, end: addDays(monthsOn(parse(dayAfter), inclusive.months, inclusive.day), -1) };
  }
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  return { start: end, end: addDays(end, Math.max(1, days)) };
}

/** Rolls a term forward until it covers today. Zero terms when it already does. */
export function rollForward(term: Term, today: string): Term & { terms: number } {
  let current = term;
  let terms = 0;
  while (current.end < today) {
    current = nextTerm(current);
    terms += 1;
  }
  return { ...current, terms };
}

/** "1 year", "6 months", "45 days" */
export function termLabel(start: string, end: string): string {
  const months = (wholeMonths(start, end) ?? wholeMonths(start, addDays(end, 1)))?.months;
  const [n, unit] = months
    ? months % 12 === 0
      ? [months / 12, "year"]
      : [months, "month"]
    : [Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** How far off a day is, to go under its date. */
export function inDays(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
}
