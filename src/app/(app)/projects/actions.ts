"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { formErrors, formValues, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import {
  linkSchema,
  milestoneSchema,
  projectPatchSchema,
  projectSchema,
  riskSchema,
  taskSchema,
} from "@/lib/projects/input";
import { TASK_STATUSES } from "@/lib/projects/labels";
import { refusal } from "@/lib/projects/refusal";
import {
  addLinkCore,
  completeMilestoneCore,
  createMilestoneCore,
  createProjectCore,
  createProjectTaskCore,
  deleteLinkCore,
  deleteMilestoneCore,
  deleteProjectCore,
  deleteProjectTaskCore,
  deleteRiskCore,
  moveProjectOnBoardCore,
  raiseRiskCore,
  reopenMilestoneCore,
  reopenRiskCore,
  resolveRiskCore,
  setProjectTasksCore,
  updateMilestoneCore,
  updateProjectCore,
  updateProjectTaskCore,
  updateRiskCore,
  type Actor,
} from "@/lib/projects/writes";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Answer = NonNullable<FormState>;

/**
 * Makes a change to a project or to something in it, then refreshes the pages
 * that show it. `noun` is what may turn out to have been deleted.
 */
async function change(
  projectId: string,
  noun: string,
  ids: string[],
  run: (actor: Actor) => Promise<{ error: "not_found" } | object | void>,
): Promise<Answer> {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  const gone = { error: `This ${noun} has been deleted.` };
  if (![projectId, ...ids].every(isUuid)) return gone;
  try {
    const result = await run({ workspaceId: workspace.id, userId: user.id });
    if (result && "error" in result) return gone;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/tasks");
  return {};
}

// --- Projects ----------------------------------------------------------------

export async function createProject(_: FormState, formData: FormData): Promise<FormState> {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  const values = formValues(formData);
  const parsed = projectSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  let id: string;
  try {
    ({ id } = await createProjectCore({
      ...parsed.data,
      workspaceId: workspace.id,
      userId: user.id,
      templateId: isUuid(values.templateId) ? values.templateId : null,
    }));
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/projects");
  redirect(`/projects/${id}`);
}

export async function saveProject(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const parsed = projectSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  const answer = await change(id, "project", [], (actor) =>
    updateProjectCore({ ...actor, id, patch: parsed.data, version: values.version }),
  );
  if (answer.error) return answer;
  redirect(`/projects/${id}`);
}

/** One change from the top of the project's page. */
export async function changeProject(id: string, patch: z.input<typeof projectPatchSchema>): Promise<Answer> {
  const parsed = projectPatchSchema.safeParse(patch);
  if (!parsed.success) return formErrors(parsed.error);
  return change(id, "project", [], (actor) => updateProjectCore({ ...actor, id, patch: parsed.data }));
}

export async function moveProject(id: string, column: string): Promise<Answer> {
  return change(id, "project", [], (actor) =>
    moveProjectOnBoardCore({ ...actor, projectId: id, targetColumn: column }),
  );
}

export async function deleteProject(id: string): Promise<Answer> {
  const answer = await change(id, "project", [], (actor) => deleteProjectCore({ ...actor, id }));
  if (answer.error) return answer;
  redirect("/projects");
}

// --- Tasks -------------------------------------------------------------------

/** Adds a task, or saves the one with this id. */
export async function saveTask(
  projectId: string,
  id: string | null,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  const parsed = taskSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  const { dueDay, ...task } = parsed.data;
  return change(projectId, "task", id ? [id] : [], (actor) =>
    id
      ? updateProjectTaskCore({ ...actor, projectId, id, patch: parsed.data, version: values.version })
      : createProjectTaskCore({ ...actor, ...task, projectId, dueAt: parseBusinessDateTime(dueDay) }),
  );
}

const taskChangeSchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  assignedTo: z.uuid().nullish(),
});

/** Sets the status or the person on one task or several. */
export async function setTasks(
  projectId: string,
  ids: string[],
  patch: z.input<typeof taskChangeSchema>,
): Promise<Answer> {
  const parsed = taskChangeSchema.safeParse(patch);
  if (!parsed.success) return { error: "Choose one from the list" };
  return change(projectId, "task", ids, (actor) =>
    setProjectTasksCore({ ...actor, projectId, ids, ...parsed.data }),
  );
}

export async function deleteTask(projectId: string, id: string): Promise<Answer> {
  return change(projectId, "task", [id], (actor) => deleteProjectTaskCore({ ...actor, projectId, id }));
}

// --- Milestones --------------------------------------------------------------

export async function saveMilestone(
  projectId: string,
  id: string | null,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  const parsed = milestoneSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  return change(projectId, "milestone", id ? [id] : [], (actor) =>
    id
      ? updateMilestoneCore({ ...actor, id, patch: parsed.data, version: values.version })
      : createMilestoneCore({ ...actor, ...parsed.data, projectId }),
  );
}

export async function setMilestoneDone(projectId: string, id: string, done: boolean): Promise<Answer> {
  return change(projectId, "milestone", [id], (actor) =>
    done ? completeMilestoneCore({ ...actor, id }) : reopenMilestoneCore({ ...actor, id }),
  );
}

export async function deleteMilestone(projectId: string, id: string): Promise<Answer> {
  return change(projectId, "milestone", [id], (actor) => deleteMilestoneCore({ ...actor, id }));
}

// --- Risks and blockers ------------------------------------------------------

export async function saveRisk(
  projectId: string,
  id: string | null,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = formValues(formData);
  const parsed = riskSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  return change(projectId, "risk", id ? [id] : [], (actor) =>
    id
      ? updateRiskCore({ ...actor, id, patch: parsed.data, version: values.version })
      : raiseRiskCore({ ...actor, ...parsed.data, projectId }),
  );
}

const resolveSchema = z.object({ resolution: textField(5000) });

export async function resolveRisk(
  projectId: string,
  id: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = resolveSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  return change(projectId, "risk", [id], (actor) =>
    resolveRiskCore({ ...actor, id, resolution: parsed.data.resolution ?? null }),
  );
}

export async function reopenRisk(projectId: string, id: string): Promise<Answer> {
  return change(projectId, "risk", [id], (actor) => reopenRiskCore({ ...actor, id }));
}

export async function deleteRisk(projectId: string, id: string): Promise<Answer> {
  return change(projectId, "risk", [id], (actor) => deleteRiskCore({ ...actor, id }));
}

// --- Links -------------------------------------------------------------------

export async function addLink(projectId: string, _: FormState, formData: FormData): Promise<FormState> {
  const parsed = linkSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  return change(projectId, "project", [], (actor) => addLinkCore({ ...actor, ...parsed.data, projectId }));
}

export async function deleteLink(projectId: string, id: string): Promise<Answer> {
  return change(projectId, "link", [id], (actor) => deleteLinkCore({ ...actor, id }));
}
