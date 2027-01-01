"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql, type AnyColumn } from "drizzle-orm";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { subjectHref, type SubjectRef } from "@/lib/crm/subjects";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { activities, contacts, deals, organizations } from "@/lib/db/schema";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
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
  if (at.getTime() > Date.now() + 60_000) {
    return { error: "That is in the future. Add a task instead.", fieldErrors: { occurredAt: "This is in the future" } };
  }
  // subject_id has no foreign key, so nothing else would stop it pointing at
  // another workspace's record.
  if (!(await entityInWorkspace(subjectType, subjectId, workspace.id))) {
    return { error: "That record no longer exists" };
  }

  // Writing up last week's call does not undo today's. greatest() skips nulls.
  const latest = (column: AnyColumn) => sql`greatest(${column}, ${at.toISOString()}::timestamptz)`;
  await db.transaction(async (tx) => {
    await tx.insert(activities).values({
      workspaceId: workspace.id,
      type,
      source: "manual",
      subjectType,
      subjectId,
      subject,
      body: body ?? null,
      occurredAt: at,
      createdBy: user.id,
    });
    // A note is not contact. The other three are.
    if (type === "note") {
      if (subjectType === "deal") {
        await tx.update(deals).set({ lastActivityAt: latest(deals.lastActivityAt) }).where(eq(deals.id, subjectId));
      }
      return;
    }
    let organizationId = subjectType === "organization" ? subjectId : null;
    if (subjectType === "contact") {
      const [c] = await tx.update(contacts).set({ lastContactedAt: latest(contacts.lastContactedAt) }).where(eq(contacts.id, subjectId))
        .returning({ organizationId: contacts.organizationId });
      organizationId = c?.organizationId ?? null;
    }
    if (subjectType === "deal") {
      const [d] = await tx.update(deals).set({ lastActivityAt: latest(deals.lastActivityAt) }).where(eq(deals.id, subjectId))
        .returning({ organizationId: deals.organizationId });
      organizationId = d?.organizationId ?? null;
    }
    if (organizationId) {
      await tx.update(organizations).set({ lastContactedAt: latest(organizations.lastContactedAt) })
        .where(and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspace.id)));
    }
  });

  revalidatePath(subjectHref({ type: subjectType, id: subjectId }));
  revalidatePath("/activity");
  return null;
}

/** Deletes something typed in by hand. What the system recorded stays. */
export async function deleteManualActivity(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return { error: "Not found" };
  const [gone] = await db
    .delete(activities)
    .where(and(eq(activities.id, id), eq(activities.workspaceId, workspace.id), eq(activities.source, "manual")))
    .returning({ type: activities.subjectType, id: activities.subjectId });
  if (!gone) return { error: "Only notes and calls typed in by hand can be deleted" };
  revalidatePath(subjectHref(gone as SubjectRef));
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
