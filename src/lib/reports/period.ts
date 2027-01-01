import { parseRange } from "@/lib/deals/filters";
import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  formatDay,
  formatDayShort,
  formatMonth,
  startOfMonth,
  startOfQuarter,
} from "@/lib/dates/calendar";

export const PERIODS = [
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "this-quarter", label: "This quarter" },
  { value: "this-year", label: "This year" },
  { value: "last-12-months", label: "Last 12 months" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["value"] | "custom";

/** Both ends are included. */
export type Dates = { from: string; to: string };

export type Period = Dates & {
  key: PeriodKey;
  /** "January 2027", for a sentence. */
  label: string;
  /** The same length of time before it, to compare with. */
  previous: Dates & { label: string };
};

export const describeDates = ({ from, to }: Dates): string => {
  if (from === to) return formatDay(from);
  if (from === startOfMonth(from) && to === endOfMonth(from)) return formatMonth(from);
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${formatDayShort(from)} to ${formatDay(to)}`
    : `${formatDay(from)} to ${formatDay(to)}`;
};

/**
 * The period a report covers. This month, quarter and year run to their last
 * day and not to today, so a deal expected on the 31st is in the same period
 * all month. `custom` reads `from` and `to`, either way round, up to ten years.
 */
export function parsePeriod(
  params: { period?: string; from?: string; to?: string },
  today: string,
): Period {
  const make = (key: PeriodKey, dates: Dates, previous: Dates): Period => ({
    key,
    ...dates,
    label: describeDates(dates),
    previous: { ...previous, label: describeDates(previous) },
  });

  if (params.period === "custom") {
    const range = parseRange(`${params.from ?? ""}..${params.to ?? ""}`);
    if (range?.from && range.to && isReal(range.from) && isReal(range.to)) {
      const [from, last] = [range.from, range.to].sort();
      const to = last > addMonths(from, 120) ? addMonths(from, 120) : last;
      const length = daysBetween(from, to) + 1;
      return make("custom", { from, to }, { from: addDays(from, -length), to: addDays(from, -1) });
    }
  }
  const month = startOfMonth(today);
  if (params.period === "this-month" || params.period === "last-month") {
    const from = params.period === "this-month" ? month : addMonths(month, -1);
    const before = addMonths(from, -1);
    return make(params.period, { from, to: endOfMonth(from) }, { from: before, to: endOfMonth(before) });
  }
  if (params.period === "this-quarter") {
    const from = startOfQuarter(today);
    const before = addMonths(from, -3);
    return make("this-quarter", { from, to: endOfQuarter(from) }, { from: before, to: endOfQuarter(before) });
  }
  if (params.period === "this-year") {
    const year = Number(today.slice(0, 4));
    return make("this-year", { from: `${year}-01-01`, to: `${year}-12-31` }, { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` });
  }
  const from = addMonths(month, -11);
  const before = addMonths(from, -12);
  return make("last-12-months", { from, to: endOfMonth(today) }, { from: before, to: addDays(from, -1) });
}

function isReal(date: string): boolean {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(date) && date >= "1990-01-01" && date <= "2199-12-31";
}

export type Bucket = Dates & {
  /** For the axis: "Jan", "4 Jan", "2027". */
  label: string;
  /** For the table and the tooltip: "Jan 2027", "4 to 10 Jan 2027". */
  name: string;
};

export type BucketUnit = "week" | "month" | "year";

/**
 * A period cut into weeks, months or years, whichever gives a readable number
 * of bars. The first and last are cut short to stay inside the period, so the
 * bars always add up to its total.
 */
export function periodBuckets({ from, to }: Dates): { unit: BucketUnit; buckets: Bucket[] } {
  const days = daysBetween(from, to) + 1;
  const unit: BucketUnit = days <= 62 ? "week" : days <= 1100 ? "month" : "year";
  const endOf = (date: string) =>
    unit === "week" ? endOfWeek(date) : unit === "month" ? endOfMonth(date) : `${date.slice(0, 4)}-12-31`;
  const buckets: Bucket[] = [];
  for (let start = from; start <= to; start = addDays(endOf(start), 1)) {
    const end = endOf(start) < to ? endOf(start) : to;
    const dates = { from: start, to: end };
    buckets.push({
      ...dates,
      label: unit === "week" ? formatDayShort(start) : unit === "month" ? formatMonth(start).slice(0, 3) : start.slice(0, 4),
      name: unit === "year" ? start.slice(0, 4) : unit === "month" ? formatMonth(start) : describeDates(dates),
    });
  }
  return { unit, buckets };
}
