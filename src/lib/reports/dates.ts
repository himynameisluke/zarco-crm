import { addMonths } from "@/lib/dates/calendar";

import type { ReportPeriod } from "./types";

/** The same day so many months ago, in UTC, or that month's last day when it is shorter. */
export function monthsAgo(now: Date, n: number): Date {
  return new Date(`${addMonths(now.toISOString().slice(0, 10), -n)}T00:00:00Z`);
}

export function periodMonths(period: ReportPeriod): number {
  return period === "3m" ? 3 : period === "12m" ? 12 : 6;
}
