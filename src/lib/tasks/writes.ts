import "server-only";
import { and, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { subjectHref, type SubjectRef } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities, deals, tasks } from "@/lib/db/schema";
import { unchangedSince } from "@/lib/forms";
import { notify } from "@/lib/notifications/notify";
import type { TaskPriorityValue, TaskStatusValue } from "@/lib/projects/labels";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type Who = { workspaceId: string; userId: string };
type Task = typeof tasks.$inferSelect;
export type OpenStatus = Exclude<TaskStatusValue, "done" | "cancelled">;

export type TaskValues = {
  title: string;
  description?: string | null;
  dueAt: Date | null;
  assignedTo: string | null;
  priority?: TaskPriorityValue;
  status?: OpenStatus;
  subject: SubjectRef | null;
};

const mine = (workspaceId: string, id: string) => and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId));

/** Tells somebody they have been given a task, unless they gave it to themselves. */
export async function tellAssignee(task: Task, userId: string) {
  if (!task.assignedTo || task.assignedTo === userId) return;
  const from = (await getWorkspaceMembers(task.workspaceId)).find((m) => m.id === userId)?.name ?? "Someone";
  await notify({
    workspaceId: task.workspaceId,
    userIds: [task.assignedTo],
    kind: "task_assigned",
    title: task.title,
    body: `${from} gave you this task`,
    href: task.subjectType && task.subjectId ? subjectHref({ type: task.subjectType, id: task.subjectId }) : "/tasks",
  });
}

export async function createTask({ workspaceId, userId }: Who, { subject, ...values }: TaskValues): Promise<Task> {
  const [task] = await db
    .insert(tasks)
    .values({
      ...values,
      workspaceId,
      subjectType: subject?.type ?? null,
      subjectId: subject?.id ?? null,
      createdBy: userId,
    })
    .returning();
  await tellAssignee(task, userId);
  return task;
}

const isOpen = (status: TaskStatusValue) => status !== "done" && status !== "cancelled";

/**
 * Saves an edit. With a `version`, from formVersion(), it is "stale" when
 * somebody has changed the task since. A closed task is opened again only by
 * unticking it, so a status sent for one is left out.
 */
export async function updateTask(
  { workspaceId, userId }: Who,
  id: string,
  { subject, status, ...values }: Partial<TaskValues>,
  version?: string,
): Promise<Task | "gone" | "stale"> {
  const result = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(tasks).where(mine(workspaceId, id)).for("update");
    if (!before) return "gone" as const;
    const moved =
      subject !== undefined && (subject?.id !== (before.subjectId ?? undefined) || subject?.type !== (before.subjectType ?? undefined));
    const [after] = await tx
      .update(tasks)
      .set({
        ...values,
        ...(isOpen(before.status) && { status }),
        // A phase and a milestone belong to the project the task was on.
        ...(moved && {
          subjectType: subject?.type ?? null,
          subjectId: subject?.id ?? null,
          projectPhaseId: null,
          milestoneId: null,
        }),
        updatedAt: new Date(),
      })
      .where(and(mine(workspaceId, id), unchangedSince(tasks.updatedAt, version)))
      .returning();
    return after ? { before, after } : ("stale" as const);
  });
  if (typeof result === "string") return result;
  if (result.after.assignedTo !== result.before.assignedTo) await tellAssignee(result.after, userId);
  return result.after;
}

/**
 * Makes a task done or not done. It is told which, and never just to switch,
 * so two people ticking the same task agree, and a tick sent twice is logged
 * once. Ticking adds a line to the timeline of whatever the task is about;
 * unticking takes that line away. Returns false when the task has gone.
 */
export async function setTaskDone(
  { workspaceId, userId }: Who,
  id: string,
  done: boolean,
  {
    reopenAs = "todo",
    source = "system",
  }: {
    /** What to go back to when unticking. */
    reopenAs?: OpenStatus;
    source?: "system" | "mcp";
  } = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [task] = await tx.select().from(tasks).where(mine(workspaceId, id)).for("update");
    if (!task) return false;
    // A cancelled task is opened by unticking it too.
    if (done ? task.status === "done" : isOpen(task.status)) return true;
    const now = new Date();
    await tx
      .update(tasks)
      .set({ status: done ? "done" : reopenAs, completedAt: done ? now : null, updatedAt: now })
      .where(mine(workspaceId, id));

    const externalId = `task:${id}`;
    if (!done) {
      await tx
        .delete(activities)
        .where(and(eq(activities.workspaceId, workspaceId), eq(activities.externalId, externalId)));
    } else if (task.subjectType && task.subjectId) {
      await tx
        .insert(activities)
        .values({
          workspaceId,
          type: "task_completed",
          source,
          subjectType: task.subjectType,
          subjectId: task.subjectId,
          subject: `Done: ${task.title}`,
          metadata: { taskId: id },
          createdBy: userId,
          occurredAt: now,
          externalId,
        })
        .onConflictDoNothing();
      if (task.subjectType === "deal") {
        await tx
          .update(deals)
          .set({ lastActivityAt: sql`greatest(${deals.lastActivityAt}, ${now.toISOString()}::timestamptz)` })
          .where(and(eq(deals.id, task.subjectId), eq(deals.workspaceId, workspaceId)));
      }
    }
    return true;
  });
}

export async function deleteTask({ workspaceId, userId }: Who, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [task] = await tx.delete(tasks).where(mine(workspaceId, id)).returning();
    if (!task) return false;
    await audit(
      {
        workspaceId,
        actorId: userId,
        via: "web",
        action: "task.deleted",
        entityType: "task",
        entityId: id,
        summary: `Deleted the task "${task.title}"`,
        before: task,
      },
      tx,
    );
    return true;
  });
}
