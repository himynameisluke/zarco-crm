"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { subjectHref, type SubjectRef } from "@/lib/crm/subjects";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { deleteLogged, isInFuture, logActivity } from "@/lib/timeline/log";
import { getTimeline } from "@/lib/timeline/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const activitySchema = z.object({
  subjectType: z.enum(["contact", "organization", "deal", "project"]),
  subjectId: z.uuid(),
  type: z.enum(["note", "call", "meeting", "email"]),
  subject: requiredText("Say what happened in a few words", 500),
  body: textField(50_000),
  occurredAt: textField(30),
});

/** Saves a note, call, meeting or email that somebody typed in. */
export async function logManualActivity(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const parsed = activitySchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { subjectType, subjectId, type, subject, body, occurredAt } = parsed.data;

  const at = occurredAt ? parseBusinessDateTime(occurredAt) : new Date();
  if (!at) return { error: "Enter a real date and time", fieldErrors: { occurredAt: "Enter a real date and time" } };
  if (isInFuture(at)) {
    return { error: "That is in the future. Add a task instead.", fieldErrors: { occurredAt: "This is in the future" } };
  }
  // subject_id has no foreign key, so nothing else would stop it pointing at
  // another workspace's record.
  if (!(await entityInWorkspace(subjectType, subjectId, workspace.id))) {
    return { error: "That record no longer exists" };
  }

  await logActivity(
    { workspaceId: workspace.id, userId: user.id },
    { subject: { type: subjectType, id: subjectId }, type, title: subject, body: body ?? null, at },
    "manual",
  );

  revalidatePath(subjectHref({ type: subjectType, id: subjectId }));
  revalidatePath("/activity");
  return null;
}

/** Deletes something typed in by hand. What the system recorded stays. */
export async function deleteManualActivity(id: string): Promise<{ error?: string } | void> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return { error: "Not found" };
  const gone = await deleteLogged({ workspaceId: workspace.id, userId: user.id }, id);
  if (!gone) return { error: "Only notes and calls typed in by hand can be deleted" };
  revalidatePath(subjectHref(gone));
  revalidatePath("/activity");
}

/** The next page of a timeline, for its "Show older" button. */
export async function loadOlderActivity(subject: SubjectRef | undefined, before: string) {
  const workspace = await requireCurrentWorkspace();
  if (subject && !(await entityInWorkspace(subject.type, subject.id, workspace.id))) {
    return { items: [], nextCursor: null };
  }
  return getTimeline({ workspaceId: workspace.id, subject, before });
}
