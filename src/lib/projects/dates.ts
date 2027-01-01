import { daysUntil } from "@/lib/dates/business";

/** Something is late from the day after it was due, not on the day. Days are UK days. */
export function isLate(due: Date | string | null | undefined, now: Date = new Date()): boolean {
  return Boolean(due) && daysUntil(due as Date | string, now) < 0;
}
