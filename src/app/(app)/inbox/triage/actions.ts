"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { fileItem, setDismissed } from "@/lib/email/triage";
import { formErrors, formValues, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const NOUN = { contact: "contact", organization: "company", deal: "deal", project: "project" };

const fileSchema = z.object({
  kind: z.enum(["contact", "organization", "deal", "project"], { error: "Choose what it is about" }),
  subjectId: z.string().optional(),
  logAs: z.enum(["note", "call", "meeting", "email"], { error: "Choose how to log it" }),
});

const TAKEN = { error: "Someone has already dealt with this one. Reload the page to see where it went." };

const refresh = () => revalidatePath("/", "layout");

/** Files an item on the timeline of the record that was chosen. */
export async function fileTriageItem(itemId: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = fileSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { kind, subjectId, logAs } = parsed.data;
  if (!subjectId) {
    const message = `Choose the ${NOUN[kind]} it is about`;
    return { error: message, fieldErrors: { subjectId: message } };
  }
  if (!(await entityInWorkspace(kind, subjectId, workspace.id))) {
    const message = `That ${NOUN[kind]} no longer exists`;
    return { error: message, fieldErrors: { subjectId: message } };
  }
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  if (!isUuid(itemId) || !(await fileItem(who, itemId, { type: kind, id: subjectId }, logAs))) return TAKEN;
  refresh();
  return null;
}

export async function dismissTriageItem(itemId: string, dismissed: boolean): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(itemId) || !(await setDismissed(workspace.id, itemId, dismissed))) return TAKEN;
  refresh();
  return {};
}
