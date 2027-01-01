"use server";

import { revalidatePath } from "next/cache";

import { formErrors, formValues, STALE_ERROR, type FormState } from "@/lib/forms";
import { requireWorkspaceAdmin } from "@/lib/workspace/current";
import { saveWorkspaceSettings } from "@/lib/workspace/settings";

import { companyDetailsSchema } from "./schema";

export async function saveCompanyDetails(version: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireWorkspaceAdmin();
  const parsed = companyDetailsSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { name, ...settings } = parsed.data;
  if (!(await saveWorkspaceSettings(workspace.id, settings, { name, version }))) return { error: STALE_ERROR };
  // The name is in the sidebar of every page.
  revalidatePath("/", "layout");
  return null;
}
