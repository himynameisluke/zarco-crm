import "server-only";
import { and, count, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { businessDateString, businessHour } from "@/lib/dates/business";
import { weekday } from "@/lib/dates/calendar";
import { db } from "@/lib/db";
import { tasks, workspaceMembers } from "@/lib/db/schema";
import type { Job } from "@/lib/jobs/types";
import { notify } from "@/lib/notifications/notify";
import { OPEN_TASK_STATUSES } from "@/lib/projects/labels";

import { reminderText } from "./reminder-text";

const FROM_HOUR = 7;

/** Sends the reminders for `now`. Safe to call all day: each person gets one a day. */
export async function sendTaskReminders(now = new Date()): Promise<{ people: number }> {
  if (businessHour(now) < FROM_HOUR) return { people: 0 };
  const today = businessDateString(now);
  const due = sql`(${tasks.dueAt} at time zone 'Europe/London')::date`;
  const rows = await db
    .select({
      workspaceId: tasks.workspaceId,
      userId: workspaceMembers.userId,
      today: count(sql`case when ${due} = ${today}::date then 1 end`),
      overdue: count(sql`case when ${due} < ${today}::date then 1 end`),
    })
    .from(tasks)
    // Somebody who has left the workspace still has tasks in their name.
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, tasks.workspaceId), eq(workspaceMembers.userId, tasks.assignedTo)),
    )
    .where(
      and(inArray(tasks.status, [...OPEN_TASK_STATUSES]), isNotNull(tasks.dueAt), sql`${due} <= ${today}::date`),
    )
    .groupBy(tasks.workspaceId, workspaceMembers.userId);

  // At the weekend, only for something due that day.
  const wanted = rows.filter((r) => r.today > 0 || weekday(today) <= 5);
  for (const row of wanted) {
    await notify({
      workspaceId: row.workspaceId,
      userIds: [row.userId],
      kind: "task_due",
      ...reminderText(row),
      href: "/tasks",
      dedupeKey: `tasks-due:${row.workspaceId}:${today}`,
    });
  }
  return { people: wanted.length };
}

export const taskRemindersJob: Job = {
  name: "task-reminders",
  description: "Tells each person in the morning which of their tasks are due or overdue",
  everyMinutes: 30,
  run: () => sendTaskReminders(),
};
