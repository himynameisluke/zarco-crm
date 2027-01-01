"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { formErrors, formValues, idField, requiredText, STALE_ERROR, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { TASK_PRIORITIES } from "@/lib/projects/labels";
import { dueAtFromText } from "@/lib/tasks/due";
import * as writes from "@/lib/tasks/writes";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { isWorkspaceMember } from "@/lib/workspace/members";

const GONE = "This task has been deleted";
const OPEN = ["todo", "in_progress", "blocked"] as const;

const taskSchema = z.object({
  title: requiredText("Say what needs doing", 500),
  description: textField(10_000),
  due: textField(60),
  assignedTo: idField,
  priority: z.enum(TASK_PRIORITIES).optional(),
  status: z.enum(OPEN).optional(),
  subjectType: z.preprocess((v) => v || null, z.enum(["contact", "organization", "deal", "project"]).nullable()),
  subjectId: idField,
});

async function who() {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  return { workspaceId: workspace.id, userId: user.id };
}

/** Tasks show on Home, on records and as a count in the sidebar, so refresh the lot. */
const refresh = () => revalidatePath("/", "layout");

type Checked = { values: writes.TaskValues } | { problem: NonNullable<FormState> };

async function check(workspaceId: string, formData: FormData): Promise<Checked> {
  const fail = (field: string, error: string): Checked => ({ problem: { error, fieldErrors: { [field]: error } } });
  const parsed = taskSchema.safeParse(formValues(formData));
  if (!parsed.success) return { problem: formErrors(parsed.error) };
  const { due, subjectType, subjectId, assignedTo, ...values } = parsed.data;

  const dueAt = due ? dueAtFromText(due) : null;
  if (due && !dueAt) return fail("due", "That is not a date we know. Try “tomorrow”, “fri” or “3 feb”.");
  if (assignedTo && !(await isWorkspaceMember(workspaceId, assignedTo))) {
    return fail("assignedTo", "That person is not in this workspace");
  }
  const subject = subjectType && subjectId ? { type: subjectType, id: subjectId } : null;
  if (subject && !(await entityInWorkspace(subject.type, subject.id, workspaceId))) {
    return fail("subjectId", "That record has been deleted. Choose another.");
  }
  return { values: { ...values, dueAt, assignedTo: assignedTo ?? null, subject } };
}

export async function createTask(_: FormState, formData: FormData): Promise<FormState> {
  const me = await who();
  const checked = await check(me.workspaceId, formData);
  if ("problem" in checked) return checked.problem;
  await writes.createTask(me, checked.values);
  refresh();
  return null;
}

export async function updateTask(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const me = await who();
  if (!isUuid(id)) return { error: GONE };
  const checked = await check(me.workspaceId, formData);
  if ("problem" in checked) return checked.problem;
  const saved = await writes.updateTask(me, id, checked.values, String(formData.get("version")));
  // The form stays open with what was typed, so leave the page under it alone.
  if (saved === "stale") return { error: STALE_ERROR };
  refresh();
  return saved === "gone" ? { error: GONE } : null;
}

/** Ticks or unticks. The list sends the state it wants, and what to put back when undoing. */
export async function setTaskDone(
  id: string,
  done: boolean,
  reopenAs?: writes.OpenStatus,
): Promise<{ error?: string }> {
  const me = await who();
  if (!isUuid(id)) return { error: GONE };
  const found = await writes.setTaskDone(me, id, done === true, { reopenAs: OPEN.find((s) => s === reopenAs) });
  refresh();
  return found ? {} : { error: GONE };
}

/** Moves a task to another day, keeping its time of day. */
export async function moveTask(id: string, dueAt: string): Promise<{ error?: string }> {
  const me = await who();
  const due = new Date(dueAt);
  if (!isUuid(id)) return { error: GONE };
  if (Number.isNaN(due.getTime())) return { error: "That is not a date" };
  const saved = await writes.updateTask(me, id, { dueAt: due });
  refresh();
  return saved === "gone" ? { error: GONE } : {};
}

export async function deleteTask(id: string): Promise<{ error?: string }> {
  const me = await who();
  const deleted = isUuid(id) && (await writes.deleteTask(me, id));
  refresh();
  return deleted ? {} : { error: GONE };
}
