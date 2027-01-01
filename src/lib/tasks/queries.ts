import "server-only";
import { and, asc, count, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import { subjectHref, subjectNames, type SubjectRef, type SubjectType } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { OPEN_TASK_STATUSES, type TaskPriorityValue, type TaskStatusValue } from "@/lib/projects/labels";
import { getWorkspaceMembers } from "@/lib/workspace/members";

/** A task as every list shows it. */
export type TaskItem = {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatusValue;
  priority: TaskPriorityValue;
  dueAt: Date | null;
  completedAt: Date | null;
  assignedTo: string | null;
  assigneeName: string | null;
  /** What it is about, when that still exists. */
  subject: { type: SubjectType; id: string; name: string; href: string } | null;
};

export type TaskQuery = {
  workspaceId: string;
  /** Somebody's id, "none" for nobody's, or leave out for everyone's. */
  assignee?: string;
  subject?: SubjectRef;
  state: "open" | "done";
  limit: number;
  offset?: number;
};

const URGENCY: Record<TaskPriorityValue, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Open tasks by due date, or done ones with the latest first, and how many there are in all. */
export async function getTasks(query: TaskQuery): Promise<{ tasks: TaskItem[]; total: number }> {
  const { workspaceId, assignee, subject, state, limit, offset = 0 } = query;
  const where: SQL | undefined = and(
    eq(tasks.workspaceId, workspaceId),
    state === "done" ? eq(tasks.status, "done") : inArray(tasks.status, [...OPEN_TASK_STATUSES]),
    assignee === "none" ? isNull(tasks.assignedTo) : assignee ? eq(tasks.assignedTo, assignee) : undefined,
    subject ? and(eq(tasks.subjectType, subject.type), eq(tasks.subjectId, subject.id)) : undefined,
  );
  const [rows, [{ total }], members] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        assignedTo: tasks.assignedTo,
        subjectType: tasks.subjectType,
        subjectId: tasks.subjectId,
      })
      .from(tasks)
      .where(where)
      // Postgres puts tasks with no date after the rest by itself.
      .orderBy(...(state === "done" ? [desc(tasks.completedAt), tasks.id] : [asc(tasks.dueAt), asc(tasks.createdAt), tasks.id]))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(tasks).where(where),
    getWorkspaceMembers(workspaceId),
  ]);

  const names = await subjectNames(workspaceId, rows.map((r) => ({ type: r.subjectType, id: r.subjectId })));
  const people = new Map(members.map((m) => [m.id, m.name]));
  const items = rows.map(({ subjectType, subjectId, ...task }): TaskItem => {
    const name = names.get(`${subjectType}:${subjectId}`);
    return {
      ...task,
      assigneeName: task.assignedTo ? (people.get(task.assignedTo) ?? "Someone who has left") : null,
      subject:
        subjectType && subjectId && name
          ? { type: subjectType, id: subjectId, name, href: subjectHref({ type: subjectType, id: subjectId }) }
          : null,
    };
  });
  if (state === "open") {
    // Due at the same moment: the more urgent one first.
    items.sort(
      (a, b) =>
        (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
        URGENCY[a.priority] - URGENCY[b.priority],
    );
  }
  return { tasks: items, total };
}
