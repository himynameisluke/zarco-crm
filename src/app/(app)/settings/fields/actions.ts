"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { addField, editField, moveField, removeField } from "@/lib/crm/custom-fields-admin";
import { CUSTOM_FIELD_TYPES, parseOptions, type CustomFieldType } from "@/lib/crm/custom-fields-values";
import { formErrors, formValues, requiredText, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const NOT_ALLOWED = "Only an owner or admin can change the fields";

/** Null for a member. They can see the fields but not change them. */
async function admin() {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  return workspace.role === "member" ? null : workspace;
}

/** Every form and page that shows a custom field. */
const refresh = () => revalidatePath("/", "layout");

const fieldSchema = z.object({
  label: requiredText("Give the field a name", 60),
  type: z.enum(CUSTOM_FIELD_TYPES.map((t) => t.value) as [CustomFieldType, ...CustomFieldType[]]),
  options: z.string().max(12_000).optional().transform((v) => parseOptions(v ?? "")),
});
const entitySchema = z.enum(["contact", "organization", "deal"]);

/** Adds a field when `id` is null, and changes one when it is not. */
export async function saveField(
  entity: z.infer<typeof entitySchema>,
  id: string | null,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await admin();
  if (!me) return { error: NOT_ALLOWED };
  const parsed = fieldSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  if (parsed.data.type === "select" && parsed.data.options.length === 0) {
    return { error: "Give at least one choice", fieldErrors: { options: "Give at least one choice" } };
  }
  const problem = id
    ? isUuid(id) && (await editField(me, id, parsed.data))
    : await addField(me, entitySchema.parse(entity), parsed.data);
  if (problem) return { error: problem, fieldErrors: { label: problem } };
  refresh();
  return null;
}

export async function shiftField(id: string, by: -1 | 1): Promise<{ error?: string }> {
  const me = await admin();
  if (!me) return { error: NOT_ALLOWED };
  if (isUuid(id)) await moveField(me, id, by === -1 ? -1 : 1);
  refresh();
  return {};
}

export async function deleteField(id: string): Promise<{ error?: string }> {
  const me = await admin();
  if (!me) return { error: NOT_ALLOWED };
  if (!isUuid(id) || !(await removeField(me, id))) return { error: "This field has been removed already" };
  refresh();
  return {};
}
