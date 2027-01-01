"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { formErrors, formValues, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { readPhases, readTemplateItems, templateSchema } from "@/lib/projects/input";
import { refusal } from "@/lib/projects/refusal";
import {
  createTemplateCore,
  deleteTemplateCore,
  saveTemplateCore,
  seedDefaultTemplatesCore,
  updateDefaultPhasesCore,
  type Actor,
} from "@/lib/projects/writes";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Answer = NonNullable<FormState>;

const GONE = { error: "This template has been deleted." };

async function currentActor(): Promise<Actor> {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  return { workspaceId: workspace.id, userId: user.id };
}

async function change(run: () => Promise<{ error: "not_found" } | object | void>): Promise<Answer> {
  try {
    const result = await run();
    if (result && "error" in result) return GONE;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/settings/projects", "layout");
  revalidatePath("/projects", "layout");
  return {};
}

export async function createTemplate(_: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  const parsed = templateSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { id } = await createTemplateCore({ ...actor, ...parsed.data });
  revalidatePath("/settings/projects");
  redirect(`/settings/projects/${id}`);
}

/** Saves the template's details and everything in it at once. */
export async function saveTemplate(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  const values = formValues(formData);
  const parsed = templateSchema.safeParse(values);
  if (!parsed.success) return formErrors(parsed.error);
  const read = readTemplateItems(values.items);
  if (read.error !== undefined) return { error: read.error };
  if (!isUuid(id)) return GONE;
  const { version } = values;
  return change(() => saveTemplateCore({ ...actor, id, values: parsed.data, items: read.items, version }));
}

export async function deleteTemplate(id: string): Promise<Answer> {
  const actor = await currentActor();
  if (!isUuid(id)) return GONE;
  const answer = await change(() => deleteTemplateCore({ ...actor, id }));
  if (answer.error) return answer;
  redirect("/settings/projects");
}

/** Adds the built-in templates to a workspace that has none. */
export async function addBuiltInTemplates(): Promise<Answer> {
  const { workspaceId } = await currentActor();
  return change(() => seedDefaultTemplatesCore(workspaceId));
}

export async function saveDefaultPhases(_: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  const { phases: json, version } = formValues(formData);
  const read = readPhases(json);
  if (read.error !== undefined) return { error: read.error };
  return change(() => updateDefaultPhasesCore({ ...actor, defaultPhases: read.phases, version }));
}
