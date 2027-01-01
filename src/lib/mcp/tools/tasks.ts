import { z } from "zod";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { markOutside, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { entityInWorkspace, memberReferenceError } from "../scope";
import { OPEN_TASK_STATUSES, TASK_PRIORITIES, TASK_STATUSES } from "@/lib/projects/labels";
import { createTask, setTaskDone, tellAssignee } from "@/lib/tasks/writes";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { UPDATE_TASK_INPUT, planTaskUpdate } from "./task-update";

const SUBJECT_TYPES = ["contact", "organization", "deal", "project"] as const;

/** A task made from an email starts with the email's words. */
const TASK_TEXT = ["title", "description"] as const;

export function registerTaskTools(server: McpServer) {
  server.registerTool(
    "create_task",
    {
      description:
        "Create a task. Title is required; everything else optional. Optionally link the task to a contact / organization / deal / project via subjectType + subjectId. If you log an audit activity (this happens automatically when the task is linked to an entity), it appears on that entity's timeline.",
      inputSchema: {
        title: z.string().trim().min(1).max(500),
        description: z.string().trim().max(5000).optional(),
        dueAt: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("ISO 8601 timestamp"),
        priority: z.enum(TASK_PRIORITIES).default("normal"),
        subjectType: z.enum(SUBJECT_TYPES).optional(),
        subjectId: z.string().uuid().optional(),
        assignedTo: z
          .string()
          .uuid()
          .optional()
          .describe("Who is to do it: an id from list_team_members. The connected person if left out. Anyone else is told they have been given it."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      if ((input.subjectType && !input.subjectId) || (!input.subjectType && input.subjectId)) {
        return textResult({
          error: "invalid_input",
          message: "subjectType and subjectId must both be provided, or neither",
        });
      }

      if (
        input.subjectType &&
        input.subjectId &&
        !(await entityInWorkspace(input.subjectType, input.subjectId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: `${input.subjectType} ${input.subjectId} does not exist in this workspace`,
        });
      }
      const assigneeError = await memberReferenceError(workspaceId, input.assignedTo, "assignedTo");
      if (assigneeError) return textResult(assigneeError);

      const inserted = await createTask(
        { workspaceId, userId },
        {
          title: input.title,
          description: input.description ?? null,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          priority: input.priority,
          assignedTo: input.assignedTo ?? userId,
          subject: input.subjectType && input.subjectId ? { type: input.subjectType, id: input.subjectId } : null,
        },
      );

      if (input.subjectType && input.subjectId) {
        await auditMcpWrite({
          workspaceId,
          type: "note",
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          subject: `Task: ${input.title}`,
          body: input.description ?? undefined,
          userId,
        });
      }

      return textResult({ created: inserted });
    },
  );

  server.registerTool(
    "complete_task",
    {
      description:
        "Mark a task as done. Records completedAt timestamp. If the task is linked to an entity, logs a task_completed audit activity on that entity's timeline. A task that is already done keeps the time it was first completed.",
      inputSchema: {
        id: z.string().uuid(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      if (!(await setTaskDone({ workspaceId, userId }, id, true, { source: "mcp" }))) {
        return textResult({ error: "not_found", id });
      }
      const [updated] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)));
      return textResult({ note: OUTSIDE_TEXT_NOTE, updated: markOutside(updated, TASK_TEXT) });
    },
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Update an existing task: status (todo / in_progress / done / blocked / cancelled), title, description, due date, priority or who it is for. Pass only what you want to change — anything omitted is left alone. Providing no editable fields is an error. Set dueAt to null to clear a due date. Moving a task to 'done' stamps completedAt and logs to the linked entity's timeline; moving it back OUT of done clears completedAt and reopens it. To simply close a task, complete_task is the shorter path.",
      inputSchema: UPDATE_TASK_INPUT,
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const [before] = await db
        .select({
          title: tasks.title,
          status: tasks.status,
          subjectType: tasks.subjectType,
          subjectId: tasks.subjectId,
          assignedTo: tasks.assignedTo,
        })
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)))
        .limit(1);
      if (!before) return textResult({ error: "not_found", id });

      const assigneeError = await memberReferenceError(workspaceId, patch.assignedTo, "assignedTo");
      if (assigneeError) return textResult(assigneeError);

      const plan = planTaskUpdate(patch, { status: before.status }, new Date());
      if ("error" in plan) return textResult(plan);

      // A status "change" to the status it already has, with nothing else in the
      // patch, would touch the row for no reason — the same phantom update
      // update_deal guards against.
      if (plan.changedFields.length === 1 && plan.changedFields[0] === "status" && patch.status === before.status) {
        return textResult({ unchanged: { id, status: before.status } });
      }

      // Ticking and unticking go through the website's code, so the timeline reads the same.
      if (plan.transition) {
        const done = plan.transition === "completed";
        if (!(await setTaskDone({ workspaceId, userId }, id, done, { source: "mcp" }))) {
          return textResult({ error: "not_found", id });
        }
      }
      const [updated] = await db
        .update(tasks)
        .set(plan.values)
        .where(and(eq(tasks.id, id), eq(tasks.workspaceId, workspaceId)))
        .returning();
      if (!updated) return textResult({ error: "not_found", id });
      if (updated.assignedTo !== before.assignedTo) await tellAssignee(updated, userId);

      if (before.subjectType && before.subjectId && plan.transition !== "completed") {
        await auditMcpWrite({
          workspaceId,
          type: "note",
          subjectType: before.subjectType,
          subjectId: before.subjectId,
          subject: plan.transition === "reopened" ? `Reopened: ${updated.title}` : `Updated task: ${updated.title}`,
          body: `Changed: ${plan.changedFields.join(", ")}`,
          userId,
        });
      }

      return textResult({ note: OUTSIDE_TEXT_NOTE, updated: markOutside(updated, TASK_TEXT) });
    },
  );

  server.registerTool(
    "list_tasks",
    {
      description:
        "List everybody's tasks, with optional filters. For 'my tasks' or 'what's on my plate?', pass assignedTo: \"me\", or the answer has the whole team's. Each has who it is for (assignedTo and assigneeName, null for nobody), and total is how many match, however many are returned. Filters: assignedTo, status (default excludes 'done' and 'cancelled' — i.e. open work), dueWithinDays (e.g. 7 = due in the next week), overdue (true = past due, not done), subjectType + subjectId (tasks linked to one entity). Default limit 50.",
      inputSchema: {
        status: z.enum(TASK_STATUSES).optional(),
        dueWithinDays: z.number().int().min(1).max(365).optional(),
        overdue: z.boolean().optional(),
        subjectType: z.enum(SUBJECT_TYPES).optional(),
        subjectId: z.string().uuid().optional(),
        assignedTo: z
          .union([z.literal("me"), z.string().uuid()])
          .optional()
          .describe("'me' for the connected person, or an id from list_team_members. Everybody's if left out."),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (
      { status, dueWithinDays, overdue, subjectType, subjectId, assignedTo, limit },
      { authInfo },
    ) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);
      const now = new Date();
      const filters = [
        eq(tasks.workspaceId, workspaceId),
        // If a specific status is requested, honour it. Otherwise default to
        // open work (excludes both 'done' and 'cancelled') since that's what
        // callers usually want.
        status
          ? eq(tasks.status, status)
          : inArray(tasks.status, OPEN_TASK_STATUSES),
        dueWithinDays
          ? and(
              isNotNull(tasks.dueAt),
              gte(tasks.dueAt, now),
              lt(
                tasks.dueAt,
                new Date(now.getTime() + dueWithinDays * 24 * 60 * 60 * 1000),
              ),
            )
          : undefined,
        overdue
          ? and(isNotNull(tasks.dueAt), lt(tasks.dueAt, now))
          : undefined,
        subjectType ? eq(tasks.subjectType, subjectType) : undefined,
        subjectId ? eq(tasks.subjectId, subjectId) : undefined,
        assignedTo ? eq(tasks.assignedTo, assignedTo === "me" ? userId : assignedTo) : undefined,
      ].filter(Boolean) as Parameters<typeof and>[number][];

      const rows = await db
        .select({
          id: tasks.id,
          title: tasks.title,
          description: tasks.description,
          status: tasks.status,
          priority: tasks.priority,
          assignedTo: tasks.assignedTo,
          dueAt: tasks.dueAt,
          completedAt: tasks.completedAt,
          subjectType: tasks.subjectType,
          subjectId: tasks.subjectId,
          createdAt: tasks.createdAt,
        })
        .from(tasks)
        .where(and(...filters))
        // dueAt asc so the most pressing comes first; nulls sort last
        .orderBy(asc(tasks.dueAt), desc(tasks.createdAt))
        .limit(limit);

      const [members, [{ total }]] = await Promise.all([
        getWorkspaceMembers(workspaceId),
        db.select({ total: count() }).from(tasks).where(and(...filters)),
      ]);
      const names = new Map(members.map((m) => [m.id, m.name]));

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        total,
        tasks: rows.map((row) => ({
          ...markOutside(row, TASK_TEXT),
          assigneeName: row.assignedTo ? (names.get(row.assignedTo) ?? null) : null,
        })),
      });
    },
  );
}
