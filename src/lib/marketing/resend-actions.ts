"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { sendEmail } from "@/lib/email/outbound";
import { getResendTransport } from "@/lib/email/transports/resend";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { deleteIntegration } from "@/lib/integrations/store";
import { requireRealWorkspaceAdmin, requireWorkspaceAdmin, type CurrentWorkspace } from "@/lib/workspace/current";

import { createWebhook, listDomains } from "./resend-api";
import { getResendConnection, getResendSender, refreshDomains, saveResendConnection, webhookUrl } from "./resend-settings";

const PAGE = "/settings/integrations";

type Done = { error?: string; message?: string };

const resendSchema = z.object({
  apiKey: textField(300),
  fromEmail: requiredText("Enter the address email goes from", 320).pipe(
    z.string().toLowerCase().email("That is not an email address"),
  ),
  fromName: textField(120),
  webhookSecret: textField(300),
});

const record = (workspace: CurrentWorkspace, action: string, summary: string) =>
  audit({
    workspaceId: workspace.id, actorId: workspace.userId, via: "web", action, entityType: "integration", entityId: null, summary,
  });

/** Saves the key and the sender. Tries the key first, so a wrong one is never kept. */
export async function saveResend(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireRealWorkspaceAdmin();
  if (!hasEncryptionKey()) return { error: "APP_ENCRYPTION_KEY is not set on the server, so a key cannot be kept safely." };
  const parsed = resendSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { fromEmail, fromName } = parsed.data;
  const apiKey = parsed.data.apiKey ?? (await getResendSender(workspace.id))?.apiKey;
  if (!apiKey) return { error: "Enter the API key", fieldErrors: { apiKey: "Enter the API key" } };
  if (parsed.data.webhookSecret && !parsed.data.webhookSecret.startsWith("whsec_")) {
    const error = "A signing secret starts with whsec_";
    return { error, fieldErrors: { webhookSecret: error } };
  }

  const lookup = await listDomains(apiKey);
  if (!lookup.ok && !lookup.sendOnly) return { error: lookup.error, fieldErrors: { apiKey: lookup.error } };
  await saveResendConnection({
    workspaceId: workspace.id,
    userId: workspace.userId,
    fromEmail,
    fromName: fromName ?? "",
    apiKey,
    webhookSecret: parsed.data.webhookSecret ?? undefined,
    lookup,
  });
  await record(workspace, "integration.save", `Saved the Resend connection, sending from ${fromEmail}`);
  revalidatePath(PAGE);
  return null;
}

/** Tells Resend where to report deliveries and bounces, and keeps the secret it answers with. */
export async function setUpWebhook(): Promise<Done> {
  const workspace = await requireRealWorkspaceAdmin();
  const sender = await getResendSender(workspace.id);
  if (!sender) return { error: "Save the API key first" };
  const created = await createWebhook(sender.apiKey, webhookUrl(workspace.id));
  if (!created.ok) return { error: created.error };
  await saveResendConnection({
    workspaceId: workspace.id,
    userId: workspace.userId,
    fromEmail: sender.fromEmail,
    fromName: sender.fromName,
    webhookSecret: created.secret,
    lookup: await listDomains(sender.apiKey),
  });
  await record(workspace, "integration.save", "Set up delivery reports from Resend");
  revalidatePath(PAGE);
  return { message: "Resend now reports deliveries and bounces here" };
}

export async function checkDomains(): Promise<Done> {
  const workspace = await requireWorkspaceAdmin();
  const lookup = await refreshDomains(workspace.id);
  revalidatePath(PAGE);
  if (!lookup) return { error: "Resend is not connected" };
  return lookup.ok ? { message: "Checked with Resend" } : { error: lookup.error };
}

export async function sendResendTest(): Promise<Done> {
  const [workspace, user] = await Promise.all([requireWorkspaceAdmin(), requireUser()]);
  const transport = await getResendTransport(workspace.id);
  if (!transport) return { error: "Resend is not connected" };
  if (!user.email) return { error: "Your account has no email address" };
  const outcome = await sendEmail(
    {
      workspaceId: workspace.id,
      kind: "direct",
      toEmail: user.email,
      subject: "Test from Zarco CRM",
      bodyHtml: "<p>This came through Resend, so campaigns will too.</p>",
      merge: {},
      trackOpens: false,
      trackClicks: false,
      sentBy: workspace.userId,
    },
    transport,
  );
  if (outcome.status === "sent") return { message: `Test sent to ${user.email}` };
  return { error: outcome.status === "skipped" ? "The test was not sent. Try again." : outcome.error };
}

export async function removeResend(): Promise<{ error?: string } | void> {
  const workspace = await requireWorkspaceAdmin();
  if (await getResendConnection(workspace.id)) {
    await deleteIntegration(workspace.id, "resend");
    await record(workspace, "integration.remove", "Removed the Resend connection");
  }
  revalidatePath(PAGE);
}
