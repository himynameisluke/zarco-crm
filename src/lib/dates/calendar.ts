// Sums with calendar dates written as YYYY-MM-DD. No time and no time zone, so
// nothing here can be an hour or a day out when the clocks change. For "what is
// the date today", use businessDateString (./business.ts).

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return iso(ms(date) + days * DAY);
}

/** Whole days from one date to another. Negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((ms(to) - ms(from)) / DAY);
}

/** The same day so many months on, or that month's last day: 31 May back 3 months is 28 February. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
}

export const startOfMonth = (date: string) => `${date.slice(0, 7)}-01`;
export const endOfMonth = (date: string) => addDays(addMonths(startOfMonth(date), 1), -1);

/** Calendar quarters: January, April, July and October. */
export function startOfQuarter(date: string): string {
  const month = Number(date.slice(5, 7));
  return `${date.slice(0, 4)}-${String(month - ((month - 1) % 3)).padStart(2, "0")}-01`;
}
export const endOfQuarter = (date: string) => endOfMonth(addMonths(startOfQuarter(date), 2));

/** 1 is Monday, 7 is Sunday. */
export function weekday(date: string): number {
  return new Date(ms(date)).getUTCDay() || 7;
}
export const startOfWeek = (date: string) => addDays(date, 1 - weekday(date));
export const endOfWeek = (date: string) => addDays(date, 7 - weekday(date));

const show = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(ms(date));

/** "3 Feb 2027" */
export const formatDay = (date: string) => show(date, { day: "numeric", month: "short", year: "numeric" });
/** "3 Feb" */
export const formatDayShort = (date: string) => show(date, { day: "numeric", month: "short" });
/** "Feb 2027" */
export const formatMonth = (date: string) => show(date, { month: "short", year: "numeric" });
/** "Wed 3 Feb 2027" */
export const formatWeekday = (date: string) =>
  show(date, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(",", "");
