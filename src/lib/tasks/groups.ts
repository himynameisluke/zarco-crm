import { businessDateString } from "@/lib/dates/business";
import { endOfWeek } from "@/lib/dates/calendar";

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

/** Open tasks under their headings. Every task is under exactly one. */
export function groupTasks<T extends { dueAt: Date | null }>(tasks: T[], now: Date): Record<TaskGroupKey, T[]> {
  const groups: Record<TaskGroupKey, T[]> = { overdue: [], today: [], week: [], later: [], none: [] };
  for (const task of tasks) groups[taskGroup(task.dueAt, now)].push(task);
  return groups;
}
