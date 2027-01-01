"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailTemplates } from "@/lib/db/schema";
import { sanitizeOutgoing } from "@/lib/email/sanitize";
import { formErrors, formValues, requiredText, STALE_ERROR, textField, unchangedSince, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { getTemplate } from "@/lib/marketing/templates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const templateSchema = z.object({
  name: requiredText("Give the template a name", 120),
  subject: textField(500),
  bodyHtml: textField(200_000),
  version: z.string().optional(),
});

/** Creates a template, or saves one when `id` is given. */
export async function saveTemplate(id: string | null, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = templateSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const values = {
    name: parsed.data.name,
    subject: parsed.data.subject ?? "",
    bodyHtml: sanitizeOutgoing(parsed.data.bodyHtml ?? ""),
  };
  if (id === null) {
    await db.insert(emailTemplates).values({ ...values, workspaceId: workspace.id, createdBy: workspace.userId });
  } else {
    if (!isUuid(id) || !(await getTemplate(workspace.id, id))) return { error: "That template is not there any more" };
    const rows = await db
      .update(emailTemplates)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(emailTemplates.id, id),
          eq(emailTemplates.workspaceId, workspace.id),
          unchangedSince(emailTemplates.updatedAt, parsed.data.version),
        ),
      )
      .returning({ id: emailTemplates.id });
    if (rows.length === 0) return { error: STALE_ERROR };
  }
  revalidatePath("/campaigns/templates");
  redirect("/campaigns/templates");
}

export async function duplicateTemplate(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const original = isUuid(id) ? await getTemplate(workspace.id, id) : null;
  if (!original) return { error: "That template is not there any more" };
  const [copy] = await db
    .insert(emailTemplates)
    .values({
      workspaceId: workspace.id,
      name: `Copy of ${original.name}`.slice(0, 120),
      subject: original.subject,
      bodyHtml: original.bodyHtml,
      createdBy: workspace.userId,
    })
    .returning({ id: emailTemplates.id });
  revalidatePath("/campaigns/templates");
  redirect(`/campaigns/templates/${copy.id}`);
}

export async function deleteTemplate(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const template = isUuid(id) ? await getTemplate(workspace.id, id) : null;
  if (template) {
    await db.transaction(async (tx) => {
      await tx
        .delete(emailTemplates)
        .where(and(eq(emailTemplates.id, id), eq(emailTemplates.workspaceId, workspace.id)));
      await audit(
        {
          workspaceId: workspace.id, actorId: workspace.userId, via: "web", action: "template.delete",
          entityType: "template", entityId: id, summary: `Deleted the template "${template.name}"`, before: template,
        },
        tx,
      );
    });
  }
  revalidatePath("/campaigns/templates");
  redirect("/campaigns/templates");
}
