"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { disconnectMailbox, listMailboxes, setPaused, updateMyMailbox } from "@/lib/email/mailboxes";
import { sanitizeOutgoing } from "@/lib/email/sanitize";
import { syncMailbox } from "@/lib/email/sync";
import { getMyMailbox } from "@/lib/email/transports/mailbox";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { deleteIntegration, getIntegration, getIntegrationSecret, saveIntegration } from "@/lib/integrations/store";
import { checkApp, TokenError } from "@/lib/microsoft/oauth";
import { requireCurrentWorkspace, requireRealWorkspaceAdmin, requireWorkspaceAdmin } from "@/lib/workspace/current";

const SETTINGS = "/settings/integrations";

const appSchema = z.object({
  tenantId: requiredText("Enter the Directory (tenant) ID")
    .regex(/^([0-9a-f-]{36}|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i, "That is not a tenant ID"),
  clientId: requiredText("Enter the Application (client) ID").regex(/^[0-9a-f-]{36}$/i, "That is not an application ID"),
  clientSecret: textField(500),
});

/** Saves the Entra app, once Microsoft has accepted it. */
export async function saveMicrosoftApp(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireRealWorkspaceAdmin();
  if (!hasEncryptionKey()) return { error: "Set APP_ENCRYPTION_KEY on the server first." };
  const parsed = appSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { tenantId, clientId, clientSecret } = parsed.data;
  const secret = clientSecret ?? (await getIntegrationSecret(workspace.id, "microsoft"));
  if (!secret) return { fieldErrors: { clientSecret: "Enter the client secret" }, error: "Enter the client secret." };
  try {
    await checkApp({ tenantId, clientId, clientSecret: secret });
  } catch (error) {
    if (error instanceof TokenError) return { error: error.message };
    throw error;
  }
  await saveIntegration({
    workspaceId: workspace.id,
    provider: "microsoft",
    config: { tenantId, clientId },
    secret: clientSecret ?? undefined,
    userId: workspace.userId,
  });
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "integration.saved",
    entityType: "integration",
    summary: "Saved the Microsoft 365 app",
  });
  revalidatePath(SETTINGS);
  return null;
}

/** Removes the app. No mailbox can sync without it, so they are all disconnected. Their mail stays. */
export async function removeMicrosoftApp(): Promise<{ error?: string }> {
  const workspace = await requireWorkspaceAdmin();
  if (!(await getIntegration(workspace.id, "microsoft"))) return {};
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  for (const box of await listMailboxes(workspace.id)) await disconnectMailbox(who, box.id, false);
  await deleteIntegration(workspace.id, "microsoft");
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "integration.removed",
    entityType: "integration",
    summary: "Removed the Microsoft 365 app",
  });
  revalidatePath(SETTINGS);
  return {};
}

/** Syncs the person's own mailbox and says how it went. */
export async function syncMyMailbox(): Promise<{ message: string } | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  const mailbox = await getMyMailbox(workspace.id, workspace.userId);
  if (!mailbox) return { error: "Your mailbox is not connected." };
  if (mailbox.status === "paused") return { error: "Your mailbox is paused. Resume it first." };
  const outcome = await syncMailbox(mailbox.id, Date.now() + 25_000);
  revalidatePath("/", "layout");
  const emails = `${outcome.stored} new ${outcome.stored === 1 ? "email" : "emails"}`;
  switch (outcome.status) {
    case "failed":
      return { error: outcome.error ?? "The sync did not finish." };
    case "busy":
      return { message: "A sync is already running. New email will show in a moment." };
    case "unfinished":
      return { message: `${emails} so far. The rest will follow over the next few minutes.` };
    default:
      return { message: outcome.stored === 0 ? "Up to date" : `Up to date. ${emails}.` };
  }
}

export async function pauseMyMailbox(paused: boolean): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  const changed = await setPaused({ workspaceId: workspace.id, userId: workspace.userId }, paused);
  revalidatePath(SETTINGS);
  return changed ? {} : { error: "Your mailbox has changed since you opened this page. Reload it." };
}

export async function setMyCalendarSync(on: boolean): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  const changed = await updateMyMailbox({ workspaceId: workspace.id, userId: workspace.userId }, { syncCalendar: on });
  revalidatePath(SETTINGS);
  return changed ? {} : { error: "Your mailbox is not connected." };
}

export async function saveMySignature(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const html = String(formData.get("signature") ?? "");
  if (html.length > 20_000) return { error: "That signature is too long. Use a smaller picture or less text." };
  const changed = await updateMyMailbox(
    { workspaceId: workspace.id, userId: workspace.userId },
    { signatureHtml: html.trim() ? sanitizeOutgoing(html) : null },
  );
  revalidatePath(SETTINGS);
  return changed ? null : { error: "Your mailbox is not connected." };
}

/** People can disconnect their own mailbox. Admins can disconnect anyone's, but only its owner can delete its mail. */
export async function disconnect(mailboxId: string, deleteMail: boolean): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  const box = (await listMailboxes(workspace.id)).find((b) => b.id === mailboxId);
  if (!box) return { error: "That mailbox is not connected any more." };
  const isOwn = box.userId === workspace.userId;
  if (!isOwn && (workspace.role === "member" || deleteMail)) return { error: "Only its owner can do that." };
  await disconnectMailbox({ workspaceId: workspace.id, userId: workspace.userId }, mailboxId, deleteMail);
  revalidatePath("/", "layout");
  return {};
}
