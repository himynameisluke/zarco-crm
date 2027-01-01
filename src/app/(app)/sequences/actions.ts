"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { sequences } from "@/lib/db/schema";
import { fieldsWithoutFallback, MERGE_FIELDS } from "@/lib/email/merge";
import { sanitizeOutgoing } from "@/lib/email/sanitize";
import { getMyMailbox, type MyMailbox } from "@/lib/email/transports/mailbox";
import { formErrors, formValues, requiredText, STALE_ERROR, textField, unchangedSince, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { countMissingFields, getList, listRecipients, sourceOf } from "@/lib/marketing/audience";
import { people } from "@/lib/marketing/figures";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import {
  addStep, answerUnsure, deleteSequence, deleteStep, describeEnrollment, enrollContacts, getSequence, getSteps, listSequences,
  moveStep, resumeEnrollment, stopEnrollment, updateStep, type Sequence, type SequenceStep,
} from "@/lib/marketing/sequences";
import { sequenceProblem, stepProblem } from "@/lib/marketing/steps";
import { RESEND_IS_BLIND, type StartAnswer } from "@/lib/marketing/waiting";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

const GONE = { error: "That sequence is not there any more" };

type Done = { error?: string; message?: string };

const sequenceSchema = z.object({
  name: requiredText("Give the sequence a name", 120),
  description: textField(300),
  version: z.string().optional(),
});

export async function createSequence(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = sequenceSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const [sequence] = await db
    .insert(sequences)
    .values({
      workspaceId: workspace.id, name: parsed.data.name, description: parsed.data.description ?? null, createdBy: workspace.userId,
    })
    .returning({ id: sequences.id });
  revalidatePath("/sequences");
  redirect(`/sequences/${sequence.id}`);
}

export async function renameSequence(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id) || !(await getSequence(workspace.id, id))) return GONE;
  const parsed = sequenceSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const rows = await db
    .update(sequences)
    .set({ name: parsed.data.name, description: parsed.data.description ?? null, updatedAt: new Date() })
    .where(
      and(
        eq(sequences.id, id),
        eq(sequences.workspaceId, workspace.id),
        unchangedSince(sequences.updatedAt, parsed.data.version),
      ),
    )
    .returning({ id: sequences.id });
  if (rows.length === 0) return { error: STALE_ERROR };
  revalidatePath("/sequences");
  redirect(`/sequences/${id}`);
}

export async function removeSequence(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const sequence = isUuid(id) ? await getSequence(workspace.id, id) : null;
  if (sequence) await deleteSequence(workspace.id, sequence, workspace.userId);
  revalidatePath("/sequences");
  redirect("/sequences");
}

async function setStatus(id: string, from: Sequence["status"][], to: Sequence["status"], message: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return GONE;
  const rows = await db
    .update(sequences)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(sequences.id, id), eq(sequences.workspaceId, workspace.id), inArray(sequences.status, from)))
    .returning({ id: sequences.id });
  revalidatePath("/sequences");
  revalidatePath(`/sequences/${id}`);
  return rows.length > 0 ? { message } : { error: "Somebody has just changed it. This is how it is now." };
}

export async function startSequence(id: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id) || !(await getSequence(workspace.id, id))) return GONE;
  const steps = await getSteps(db, id);
  const problem = sequenceProblem(steps);
  if (problem) return { error: problem };
  if (steps.some((s) => s.kind === "email")) {
    const settings = await getWorkspaceSettings(workspace.id);
    if (!settings.legalName.trim() || !settings.registeredAddress.trim()) {
      return { error: "Fill in your company name and address in Settings first. UK law wants them in business email." };
    }
  }
  return setStatus(id, ["draft", "paused"], "active", "The sequence is running");
}

export async function pauseSequence(id: string): Promise<Done> {
  return setStatus(id, ["active"], "paused", "Paused. Nobody gets their next step until you resume it.");
}

// --- Steps -----------------------------------------------------------------

const stepSchema = z
  .object({
    kind: z.enum(["email", "task"]),
    delayDays: z.coerce
      .number({ error: "Enter a number of days" })
      .int("Enter a whole number of days")
      .min(0, "Enter 0 or more")
      .max(365, "Keep this to a year or less"),
    subject: textField(500),
    bodyHtml: textField(200_000),
    taskTitle: textField(200),
    version: z.string().optional(),
  })
  .transform((s) => ({
    version: s.version,
    fields: {
      kind: s.kind,
      delayDays: s.delayDays,
      subject: s.kind === "email" ? (s.subject ?? null) : null,
      bodyHtml: s.kind === "email" ? sanitizeOutgoing(s.bodyHtml ?? "") : null,
      taskTitle: s.kind === "task" ? (s.taskTitle ?? null) : null,
    },
  }));

/** Adds a step at a place, or saves one when `stepId` is given. */
export async function saveStep(
  sequenceId: string,
  target: { stepId: string } | { position: number },
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(sequenceId)) return GONE;
  const parsed = stepSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { version, fields } = parsed.data;
  const problem = stepProblem(fields);
  if (problem) return { error: fields.kind === "task" ? "Say what the task is" : `This ${problem}.` };
  const result =
    "stepId" in target
      ? isUuid(target.stepId)
        ? await updateStep(workspace.id, sequenceId, target.stepId, fields, version, workspace.userId)
        : GONE
      : await addStep(workspace.id, sequenceId, Math.trunc(Number(target.position)) || 0, fields, workspace.userId);
  if (result.error) return { error: result.error };
  revalidatePath(`/sequences/${sequenceId}`);
  redirect(`/sequences/${sequenceId}`);
}

export async function removeStep(sequenceId: string, stepId: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(sequenceId) || !isUuid(stepId)) return GONE;
  const result = await deleteStep(workspace.id, sequenceId, stepId, workspace.userId);
  revalidatePath(`/sequences/${sequenceId}`);
  return result;
}

export async function shiftStep(sequenceId: string, stepId: string, by: 1 | -1): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(sequenceId) || !isUuid(stepId)) return GONE;
  const result = await moveStep(workspace.id, sequenceId, stepId, by === 1 ? 1 : -1);
  revalidatePath(`/sequences/${sequenceId}`);
  return result;
}

// --- People ----------------------------------------------------------------

/**
 * Starts contacts on a sequence, from the mailbox of whoever asks. If there is
 * something they should know first, it says so and starts nobody until the same
 * comes again, `confirmed`.
 */
export async function startContacts(
  sequenceId: string,
  contactIds: string[],
  { again = false, confirmed = false }: { again?: boolean; confirmed?: boolean } = {},
): Promise<StartAnswer> {
  const workspace = await requireCurrentWorkspace();
  const ids = Array.isArray(contactIds) ? contactIds.filter(isUuid) : [];
  if (!isUuid(sequenceId)) return GONE;
  if (ids.length === 0) return { error: "Choose somebody first" };
  const [mailbox, connection, steps] = await Promise.all([
    getMyMailbox(workspace.id, workspace.userId),
    getResendConnection(workspace.id),
    getSteps(db, sequenceId),
  ]);
  const emails = steps.filter((s) => s.kind === "email");
  if (emails.length > 0) {
    if (!mailbox && !connection) {
      return { error: "There is nothing to send from yet. Connect your mailbox in Settings, or ask an admin to connect Resend." };
    }
    // Not quietly through Resend instead: the answers would go where nobody looks for them.
    if (mailbox?.status === "needs_reconnect") {
      return { error: "Your mailbox has to be connected again first. Do that in Settings, Connections." };
    }
    if (!confirmed) {
      const points = await whatToKnow(workspace.id, emails, ids, mailbox);
      if (points.length > 0) {
        const title = `Before ${ids.length === 1 ? "they" : people(ids.length)} start`;
        return { ask: { title, points, confirmLabel: "Start anyway" } };
      }
    }
  }
  const result = await enrollContacts({
    workspaceId: workspace.id, sequenceId, contactIds: ids, userId: workspace.userId, mailboxId: mailbox?.id ?? null, again,
  });
  if ("error" in result) return result;
  revalidatePath(`/sequences/${sequenceId}`);
  if (ids.length === 1) revalidatePath(`/contacts/${ids[0]}`);
  const message = describeEnrollment(result);
  return result.added > 0 ? { message } : { error: message };
}

/** What somebody would want to know before people get these emails. */
async function whatToKnow(
  workspaceId: string,
  emails: SequenceStep[],
  contactIds: string[],
  mailbox: MyMailbox | null,
): Promise<string[]> {
  const points: string[] = [];
  if (!mailbox) points.push(RESEND_IS_BLIND);
  else if (mailbox.status === "paused") points.push("Your mailbox is paused. Nothing goes until you resume it in Settings, Connections.");
  const gaps = fieldsWithoutFallback(...emails.flatMap((s) => [s.subject ?? "", s.bodyHtml ?? ""]));
  const missing = await countMissingFields(workspaceId, { contactIds }, gaps);
  for (const { key, label } of MERGE_FIELDS) {
    const n = missing[key] ?? 0;
    if (n === 0) continue;
    const who = contactIds.length === 1 ? "They have" : `${people(n)} ${n === 1 ? "has" : "have"}`;
    points.push(`${who} no ${label.toLowerCase()}, so there will be a gap where an email says {{${key}}}. Fill it in, or write {{${key}|something else}} in the step.`);
  }
  return points;
}

export async function startList(sequenceId: string, listId: string, confirmed = false): Promise<StartAnswer> {
  const workspace = await requireCurrentWorkspace();
  const list = isUuid(listId) ? await getList(workspace.id, listId) : null;
  if (!list) return { error: "That list is not there any more" };
  const recipients = await listRecipients(db, workspace.id, sourceOf(list));
  if (recipients.length === 0) return { error: "Nobody on that list can be emailed" };
  return startContacts(sequenceId, recipients.map((r) => r.contactId), { confirmed });
}

export async function stopPerson(enrollmentId: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const done = isUuid(enrollmentId) && (await stopEnrollment(workspace.id, enrollmentId));
  revalidatePath("/sequences", "layout");
  revalidatePath("/contacts/[id]", "page");
  return done ? { message: "Stopped" } : { error: "They are not in it any more" };
}

/** They looked in Sent Items, and the email is there or it is not. */
export async function settlePerson(enrollmentId: string, didGo: boolean): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const done = isUuid(enrollmentId) && (await answerUnsure(workspace.id, enrollmentId, didGo === true));
  revalidatePath("/sequences", "layout");
  revalidatePath("/contacts/[id]", "page");
  if (!done) return { error: "That has been settled already, or they are in it again" };
  return { message: didGo ? "Carrying on with the next step" : "It will be sent again" };
}

export async function resumePerson(enrollmentId: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const done = isUuid(enrollmentId) && (await resumeEnrollment(workspace.id, enrollmentId));
  revalidatePath("/sequences", "layout");
  revalidatePath("/contacts/[id]", "page");
  return done ? { message: "Carrying on" } : { error: "They cannot carry on: they may be in it again already" };
}

/** The running sequences, for the menus on the contacts table. */
export async function runningSequences(): Promise<Array<{ id: string; name: string }>> {
  const workspace = await requireCurrentWorkspace();
  const { rows } = await listSequences(workspace.id, { query: "", status: "active", limit: 200, offset: 0 });
  return rows.map(({ sequence }) => ({ id: sequence.id, name: sequence.name }));
}
