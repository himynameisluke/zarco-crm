"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { inlineImages } from "@/lib/email/attachments";
import { getSubjectOfThread, removeThread, setThreadArchived, setThreadLinks, setThreadRead } from "@/lib/email/conversation";
import { getMessage } from "@/lib/email/inbox";
import { readableMessage } from "@/lib/email/message-view";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

// What can be done to a conversation. None of it changes anything in Outlook.

type Result = { error?: string };

const GONE = { error: "That conversation is no longer in the CRM." };

/** The list, the conversation, and the number beside Inbox in the menu. */
const refresh = () => revalidatePath("/inbox", "layout");

export async function archiveThread(threadId: string, archived: boolean): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  const outcome = isUuid(threadId) ? await setThreadArchived(who, threadId, archived) : "gone";
  if (outcome === "gone") return GONE;
  if (outcome === "not yours") return { error: "That is in a colleague's mailbox, so only they can archive it." };
  refresh();
  return {};
}

export async function markThread(threadId: string, read: boolean): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(threadId) || !(await setThreadRead(workspace.id, threadId, read))) return GONE;
  refresh();
  return {};
}

/** Changes one of the three records a conversation is filed under. Null takes it off. */
export async function linkThread(
  threadId: string,
  kind: "contact" | "organization" | "deal",
  id: string | null,
): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(threadId)) return GONE;
  if (!["contact", "organization", "deal"].includes(kind)) return { error: "Choose a contact, a company or a deal." };
  if (id && !(await entityInWorkspace(kind, id, workspace.id))) return { error: "That record no longer exists." };
  if (!(await setThreadLinks(workspace.id, threadId, kind, id))) return GONE;
  refresh();
  return {};
}

/** Takes a conversation out and goes back to the list it was opened from. */
export async function removeFromCrm(threadId: string, listHref: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  if (!isUuid(threadId) || !(await removeThread(who, threadId))) return GONE;
  refresh();
  redirect(listHref.startsWith("/inbox") ? listHref : "/inbox");
}

const taskSchema = z.object({
  title: requiredText("Say what needs doing"),
  description: textField(5000),
  dueAt: textField(40),
  assignedTo: textField(40),
});

/** Makes a task about whoever a conversation is with. */
export async function taskFromThread(threadId: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const parsed = taskSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { title, description, dueAt, assignedTo } = parsed.data;
  const due = dueAt ? parseBusinessDateTime(dueAt) : null;
  if (dueAt && !due) return { error: "Enter a real date", fieldErrors: { dueAt: "Enter a real date" } };
  const members = await getWorkspaceMembers(workspace.id);
  if (assignedTo && !members.some((m) => m.id === assignedTo)) {
    return { error: "That person is not in this team", fieldErrors: { assignedTo: "Choose someone else" } };
  }
  const subject = isUuid(threadId) ? await getSubjectOfThread(workspace.id, threadId) : null;
  if (!subject) return GONE;
  await db.insert(tasks).values({
    workspaceId: workspace.id,
    title,
    description: description ?? null,
    dueAt: due,
    subjectType: subject.ref?.type ?? null,
    subjectId: subject.ref?.id ?? null,
    createdBy: workspace.userId,
    assignedTo: assignedTo || workspace.userId,
  });
  revalidatePath("/", "layout");
  return null;
}

/** The same message with its pictures: those on the web, and those that came inside it. */
export async function messageWithImages(
  messageId: string,
): Promise<{ body: string; quoted: string | null } | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  const message = isUuid(messageId) ? await getMessage(workspace.id, messageId) : null;
  if (!message) return { error: "That email is no longer in the CRM." };
  // Without Microsoft there are still the pictures on the web.
  const inline = /cid:/i.test(message.bodyHtml ?? "") ? await inlineImages(workspace.id, messageId).catch(() => undefined) : undefined;
  const { body, quoted } = readableMessage(message, { images: true, inlineImages: inline });
  return { body, quoted };
}
