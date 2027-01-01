import "server-only";
import { and, asc, count, desc, eq, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";

import { subjectHref, subjectNames, type SubjectRef, type SubjectType } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { formVersion } from "@/lib/forms";
import { OPEN_TASK_STATUSES, type TaskPriorityValue, type TaskStatusValue } from "@/lib/projects/labels";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { groupStarts, TASK_GROUPS, type TaskGroupKey } from "./groups";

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
  /** For the edit form: see unchangedSince(). */
  version: string;
};

export type TaskQuery = {
  workspaceId: string;
  /** Somebody's id, "none" for nobody's, or leave out for everyone's. */
  assignee?: string;
  subject?: SubjectRef;
  /** "done" has the cancelled ones too: there is nothing more to do about either. */
  state: "open" | "done";
  /** Only the open ones under one heading. */
  group?: TaskGroupKey;
  limit: number;
  offset?: number;
};

const COLUMNS = {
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
  updatedAt: tasks.updatedAt,
};
type Row = Pick<typeof tasks.$inferSelect, keyof typeof COLUMNS>;

function matching({ workspaceId, assignee, subject, state }: Pick<TaskQuery, "workspaceId" | "assignee" | "subject" | "state">) {
  return and(
    eq(tasks.workspaceId, workspaceId),
    inArray(tasks.status, state === "done" ? ["done", "cancelled"] : [...OPEN_TASK_STATUSES]),
    assignee === "none" ? isNull(tasks.assignedTo) : assignee ? eq(tasks.assignedTo, assignee) : undefined,
    subject ? and(eq(tasks.subjectType, subject.type), eq(tasks.subjectId, subject.id)) : undefined,
  );
}

/** taskGroup() as a column. */
function groupColumn(now: Date): SQL<TaskGroupKey> {
  const { today, tomorrow, nextWeek } = groupStarts(now);
  const before = (moment: Date) => sql`${tasks.dueAt} < ${moment.toISOString()}::timestamptz`;
  return sql<TaskGroupKey>`case when ${tasks.dueAt} is null then 'none' when ${before(today)} then 'overdue'
    when ${before(tomorrow)} then 'today' when ${before(nextWeek)} then 'week' else 'later' end`;
}

/** Soonest first, and of those due at one moment the most urgent. Tasks with no date come after the rest. */
const OPEN_ORDER: SQL[] = [asc(tasks.dueAt), desc(tasks.priority), asc(tasks.createdAt), asc(tasks.id)];
/** A cancelled task has no day it was done, so it goes by when it was last touched. */
const CLOSED_ORDER: SQL[] = [desc(sql`coalesce(${tasks.completedAt}, ${tasks.updatedAt})`), asc(tasks.id)];

/** Open tasks by due date, or closed ones with the latest first, and how many there are in all. */
export async function getTasks(query: TaskQuery): Promise<{ tasks: TaskItem[]; total: number }> {
  const { workspaceId, state, group, limit, offset = 0 } = query;
  const where = and(matching(query), group ? sql`${groupColumn(new Date())} = ${group}` : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(COLUMNS)
      .from(tasks)
      .where(where)
      .orderBy(...(state === "done" ? CLOSED_ORDER : OPEN_ORDER))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(tasks).where(where),
  ]);
  return { tasks: await describe(workspaceId, rows), total };
}

export type TaskGroup = { tasks: TaskItem[]; total: number };

/** The first open tasks under each heading, and how many each has in all. */
export async function getTaskGroups(
  query: Pick<TaskQuery, "workspaceId" | "assignee"> & { perGroup: number },
): Promise<Record<TaskGroupKey, TaskGroup> & { total: number }> {
  const group = groupColumn(new Date());
  const ranked = db
    .select({
      ...COLUMNS,
      group: group.as("task_group"),
      place: sql<number>`row_number() over (partition by ${group} order by ${sql.join(OPEN_ORDER, sql`, `)})::int`.as("place"),
      inGroup: sql<number>`count(*) over (partition by ${group})::int`.as("in_group"),
    })
    .from(tasks)
    .where(matching({ ...query, state: "open" }))
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.place, query.perGroup)).orderBy(ranked.place);
  const described = await describe(query.workspaceId, rows);
  const groups = Object.fromEntries(
    TASK_GROUPS.map(({ key }) => [
      key,
      { tasks: described.filter((_, i) => rows[i].group === key), total: rows.find((r) => r.group === key)?.inGroup ?? 0 },
    ]),
  ) as Record<TaskGroupKey, TaskGroup>;
  return { ...groups, total: TASK_GROUPS.reduce((sum, { key }) => sum + groups[key].total, 0) };
}

/** Adds the names of who each is for and what it is about. */
async function describe(workspaceId: string, rows: Row[]): Promise<TaskItem[]> {
  const [members, names] = await Promise.all([
    getWorkspaceMembers(workspaceId),
    subjectNames(workspaceId, rows.map((r) => ({ type: r.subjectType, id: r.subjectId }))),
  ]);
  const people = new Map(members.map((m) => [m.id, m.name]));
  return rows.map(({ id, title, description, status, priority, dueAt, completedAt, assignedTo, subjectType, subjectId, updatedAt }) => {
    const name = names.get(`${subjectType}:${subjectId}`);
    return {
      id,
      title,
      description,
      status,
      priority,
      dueAt,
      completedAt,
      assignedTo,
      assigneeName: assignedTo ? (people.get(assignedTo) ?? "Someone who has left") : null,
      subject:
        subjectType && subjectId && name
          ? { type: subjectType, id: subjectId, name, href: subjectHref({ type: subjectType, id: subjectId }) }
          : null,
      version: formVersion(updatedAt),
    };
  });
}
