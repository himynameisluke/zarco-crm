import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { addDays, endOfWeek } from "@/lib/dates/calendar";

export const TASK_GROUPS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "later", label: "Later" },
  { key: "none", label: "No date" },
] as const;
export type TaskGroupKey = (typeof TASK_GROUPS)[number]["key"];

/**
 * Where an open task belongs on the list. A task is overdue from the day after
 * it is due, and the week ends on Sunday. UK days.
 */
export function taskGroup(dueAt: Date | null, now: Date): TaskGroupKey {
  if (!dueAt) return "none";
  const today = businessDateString(now);
  const due = businessDateString(dueAt);
  if (due < today) return "overdue";
  if (due === today) return "today";
  return due <= endOfWeek(today) ? "week" : "later";
}

/** Where "Today", the day after and next week start. taskGroup() for the database, which sorts by the moment. */
export function groupStarts(now: Date): { today: Date; tomorrow: Date; nextWeek: Date } {
  const start = (date: string) => parseBusinessDateTime(`${date}T00:00`)!;
  const today = businessDateString(now);
  return { today: start(today), tomorrow: start(addDays(today, 1)), nextWeek: start(addDays(endOfWeek(today), 1)) };
}
