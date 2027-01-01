"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { emailCampaigns, emailSends } from "@/lib/db/schema";
import { mergeSubject } from "@/lib/email/merge";
import { sendEmail } from "@/lib/email/outbound";
import { sanitizeOutgoing } from "@/lib/email/sanitize";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { getResendTransport } from "@/lib/email/transports/resend";
import {
  emailField, formErrors, formValues, formVersion, idField, requiredText, STALE_ERROR, textField, unchangedSince,
  type FormState,
} from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { runJobNow } from "@/lib/jobs/runner";
import { getAudiencePerson, getList, mergeDataFor } from "@/lib/marketing/audience";
import {
  campaignSenderName, cancelCampaign, changeStatus, checkAndLaunch, getCampaign, getMailbox, getOwnMailbox, retryFailed,
  reviewCampaign, type Campaign,
} from "@/lib/marketing/campaigns";
import { createListOf } from "@/lib/marketing/lists";
import { getResendConnection, maySendFrom, refreshDomains } from "@/lib/marketing/resend-settings";
import { requireCurrentWorkspace, type CurrentWorkspace } from "@/lib/workspace/current";

const GONE = { error: "That campaign is not there any more" };

const campaignSchema = z.object({
  name: requiredText("Give the campaign a name", 200),
  listId: idField,
  /** "resend", or the id of a mailbox. */
  sender: z.union([z.literal("resend"), z.string().uuid("Choose what it goes from")]).default("resend"),
  fromEmail: emailField,
  fromName: textField(120),
  replyTo: emailField,
  subject: textField(500),
  previewText: textField(200),
  bodyHtml: textField(200_000),
  trackOpens: z.string().optional(),
  trackClicks: z.string().optional(),
  version: z.string().optional(),
});

/** The form as a row to save, or what is wrong with it. */
async function readForm(workspace: CurrentWorkspace, formData: FormData, existing: Campaign | null) {
  const parsed = campaignSchema.safeParse(formValues(formData));
  if (!parsed.success) return { problem: formErrors(parsed.error) };
  const f = parsed.data;
  const wrong = (field: string, error: string) => ({ problem: { error, fieldErrors: { [field]: error } } });
  if (f.listId && !(await getList(workspace.id, f.listId))) return wrong("listId", "That list is not there any more");

  const values = {
    name: f.name,
    listId: f.listId ?? null,
    fromName: f.fromName ?? null,
    replyTo: f.replyTo ?? null,
    subject: f.subject ?? "",
    previewText: f.previewText ?? null,
    bodyHtml: sanitizeOutgoing(f.bodyHtml ?? ""),
    trackOpens: f.trackOpens === "on",
    trackClicks: f.trackClicks === "on",
  };

  if (f.sender !== "resend") {
    const mailbox = await getMailbox(workspace.id, f.sender);
    // Your own, or the one it has already: a colleague may fix a typo without taking it over.
    if (!mailbox || (mailbox.userId !== workspace.userId && mailbox.id !== existing?.mailboxId)) {
      return wrong("sender", "You can only send from your own mailbox");
    }
    return { values: { ...values, transport: "mailbox" as const, mailboxId: mailbox.id, fromEmail: mailbox.email } };
  }

  let connection = await getResendConnection(workspace.id);
  if (connection && f.fromEmail && !maySendFrom(f.fromEmail, connection)) {
    await refreshDomains(workspace.id);
    connection = await getResendConnection(workspace.id);
    if (connection && !maySendFrom(f.fromEmail, connection)) {
      return wrong("fromEmail", "Resend has not verified that domain as ours. Use an address at a domain that it has.");
    }
  }
  return {
    values: {
      ...values,
      transport: "resend" as const,
      mailboxId: null,
      // With nothing to check it against, an address is not worth keeping.
      fromEmail: connection ? (f.fromEmail ?? "") : "",
    },
  };
}

export async function createCampaign(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const read = await readForm(workspace, formData, null);
  if (!read.values) return read.problem;
  const [campaign] = await db
    .insert(emailCampaigns)
    .values({ ...read.values, workspaceId: workspace.id, status: "draft", createdBy: workspace.userId })
    .returning({ id: emailCampaigns.id });
  revalidatePath("/campaigns");
  redirect(`/campaigns/${campaign.id}`);
}

export async function updateCampaign(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const existing = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!existing) return GONE;
  if (existing.status !== "draft") return { error: "This campaign is no longer a draft, so it cannot be changed." };
  const read = await readForm(workspace, formData, existing);
  if (!read.values) return read.problem;
  const rows = await db
    .update(emailCampaigns)
    .set({ ...read.values, updatedAt: new Date() })
    .where(
      and(
        eq(emailCampaigns.id, id),
        eq(emailCampaigns.workspaceId, workspace.id),
        eq(emailCampaigns.status, "draft"),
        unchangedSince(emailCampaigns.updatedAt, formValues(formData).version),
      ),
    )
    .returning({ id: emailCampaigns.id });
  if (rows.length === 0) return { error: STALE_ERROR };
  revalidatePath("/campaigns");
  redirect(`/campaigns/${id}`);
}

export async function duplicateCampaign(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const original = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!original) return GONE;
  const mailbox = await getOwnMailbox(workspace.id, workspace.userId);
  // Somebody else's mailbox does not come with the copy.
  const keepsMailbox = original.transport === "mailbox" && original.mailboxId === mailbox?.id;
  const connection = await getResendConnection(workspace.id);
  const [copy] = await db
    .insert(emailCampaigns)
    .values({
      workspaceId: workspace.id,
      name: `Copy of ${original.name}`.slice(0, 200),
      subject: original.subject,
      previewText: original.previewText,
      bodyHtml: sanitizeOutgoing(original.bodyHtml),
      listId: original.listId,
      transport: keepsMailbox ? "mailbox" : "resend",
      mailboxId: keepsMailbox ? original.mailboxId : null,
      fromEmail: original.transport === "mailbox" && !keepsMailbox ? (connection?.fromEmail ?? "") : original.fromEmail,
      fromName: original.fromName,
      replyTo: original.replyTo,
      trackOpens: original.trackOpens,
      trackClicks: original.trackClicks,
      createdBy: workspace.userId,
    })
    .returning({ id: emailCampaigns.id });
  revalidatePath("/campaigns");
  redirect(`/campaigns/${copy.id}/edit`);
}

export async function deleteCampaign(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const campaign = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!campaign) redirect("/campaigns");
  const done = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(emailCampaigns)
      .where(
        and(
          eq(emailCampaigns.id, id),
          eq(emailCampaigns.workspaceId, workspace.id),
          inArray(emailCampaigns.status, ["draft", "scheduled", "sent", "cancelled"]),
        ),
      )
      .returning({ id: emailCampaigns.id });
    if (rows.length === 0) return false;
    // Emails that went stay: their unsubscribe links must go on working.
    await tx
      .delete(emailSends)
      .where(and(eq(emailSends.workspaceId, workspace.id), eq(emailSends.campaignId, id), eq(emailSends.status, "queued")));
    await audit(
      {
        workspaceId: workspace.id, actorId: workspace.userId, via: "web", action: "campaign.delete",
        entityType: "campaign", entityId: id, summary: `Deleted the campaign "${campaign.name}"`, before: campaign,
      },
      tx,
    );
    return true;
  });
  if (!done) return { error: "It is still going out. Cancel it first." };
  revalidatePath("/campaigns");
  redirect("/campaigns");
}

type Done = { error?: string; message?: string };

/** One copy to whoever asks, as the person being previewed would get it. */
export async function sendTest(id: string, asContactId: string | null): Promise<Done> {
  const [workspace, user] = await Promise.all([requireCurrentWorkspace(), requireUser()]);
  const campaign = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!campaign) return GONE;
  if (!user.email) return { error: "Your account has no email address" };
  if (!campaign.subject.trim() || !campaign.bodyHtml.trim()) return { error: "Write the subject and the email first" };

  const viaMailbox = campaign.transport === "mailbox";
  const { checks } = await reviewCampaign(campaign, { userId: workspace.userId, isAdmin: false }, { askResend: true });
  const senderProblem = checks.find((c) => c.about === "sender" && c.level === "stop");
  if (senderProblem) return { error: senderProblem.title };
  const transport = viaMailbox
    ? campaign.mailboxId && (await getMailboxTransport(workspace.id, campaign.mailboxId))
    : await getResendTransport(workspace.id);
  if (!transport) return { error: viaMailbox ? "Your mailbox is not connected" : "Resend is not connected" };

  const person = isUuid(asContactId) ? await getAudiencePerson(workspace.id, asContactId) : null;
  const senderName = await campaignSenderName(campaign);
  const merge = mergeDataFor(person ?? { firstName: null, lastName: null, title: null, company: null }, senderName);
  const outcome = await sendEmail(
    {
      workspaceId: workspace.id,
      kind: "campaign",
      toEmail: user.email,
      subject: `[Test] ${campaign.subject}`,
      bodyHtml: campaign.bodyHtml,
      merge,
      trackOpens: false,
      trackClicks: false,
      sentBy: workspace.userId,
    },
    transport,
    {
      test: true,
      from: viaMailbox ? undefined : { email: campaign.fromEmail, name: campaign.fromName },
      replyTo: campaign.replyTo,
      previewText: mergeSubject(campaign.previewText ?? "", merge),
    },
  );
  if (outcome.status === "sent") return { message: `Test sent to ${user.email}` };
  if (outcome.status === "failed" && outcome.unsure) return { error: `Nobody knows whether the test went. Look in the inbox of ${user.email}.` };
  return { error: outcome.status === "skipped" ? "The test was not sent. Try again." : outcome.error };
}

const startSending = () =>
  after(async () => {
    await runJobNow("campaigns");
  });

export async function sendCampaign(id: string, expected: number, version: string): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  const campaign = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!campaign) return GONE;
  if (campaign.status !== "draft" && campaign.status !== "scheduled") {
    return { error: "Somebody has sent it already. Reload the page to see how it is doing." };
  }
  if (formVersion(campaign.updatedAt) !== version) return { error: STALE_ERROR };
  const result = await checkAndLaunch({ campaign, actorId: workspace.userId, expected });
  if ("error" in result) return result;
  startSending();
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${id}`);
  return {};
}

export async function scheduleCampaign(id: string, version: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const campaign = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!campaign) return GONE;
  if (campaign.status !== "draft") return { error: "Only a draft can be scheduled. Reload the page to see it as it is now." };
  if (formVersion(campaign.updatedAt) !== version) return { error: STALE_ERROR };
  const at = parseBusinessDateTime(formValues(formData).at);
  if (!at) return { error: "Choose a day and a time" };
  if (at.getTime() < Date.now() + 60_000) return { error: "Choose a time in the future, or press Send" };
  if (at.getTime() > Date.now() + 366 * 86_400_000) return { error: "Choose a time within the next year" };
  const { checks } = await reviewCampaign(campaign, { userId: workspace.userId, isAdmin: false }, { askResend: true });
  const problem = checks.find((c) => c.level === "stop");
  if (problem) return { error: `${problem.title}. Put that right first.` };
  const done = await changeStatus(workspace.id, id, ["draft"], "scheduled", { scheduledAt: at });
  if (!done) return { error: STALE_ERROR };
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${id}`);
  return {};
}

/** A status change by button. Says so when somebody else got there first. */
async function move(
  id: string,
  change: (workspace: CurrentWorkspace) => Promise<boolean>,
  message?: string,
): Promise<Done> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return GONE;
  const done = await change(workspace);
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${id}`);
  return done ? { message } : { error: "It has moved on since you opened this page. This is how it is now." };
}

export async function unscheduleCampaign(id: string): Promise<Done> {
  return move(id, (w) => changeStatus(w.id, id, ["scheduled"], "draft", { scheduledAt: null }), "Back to a draft");
}

export async function pauseCampaign(id: string): Promise<Done> {
  return move(id, (w) => changeStatus(w.id, id, ["sending"], "paused"), "Paused");
}

export async function resumeCampaign(id: string): Promise<Done> {
  return move(
    id,
    async (w) => {
      // Clears an old error, if whatever stopped it has been put right.
      await refreshDomains(w.id);
      const done = await changeStatus(w.id, id, ["paused"], "sending");
      if (done) startSending();
      return done;
    },
    "Sending again",
  );
}

export async function stopCampaign(id: string): Promise<Done> {
  return move(id, (w) => cancelCampaign(w.id, id, w.userId));
}

export async function retryFailedSends(id: string): Promise<Done> {
  return move(
    id,
    async (w) => {
      const done = await retryFailed(w.id, id);
      if (done) startSending();
      return done;
    },
    "Trying them again",
  );
}

/** A fixed list of the people who clicked a link, for the next campaign or a call. */
export async function listFromClicks(id: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const campaign = isUuid(id) ? await getCampaign(workspace.id, id) : null;
  if (!campaign) return GONE;
  const clicked = await db
    .select({ contactId: emailSends.contactId })
    .from(emailSends)
    .where(and(eq(emailSends.campaignId, id), isNotNull(emailSends.clickedAt), isNotNull(emailSends.contactId)));
  if (clicked.length === 0) return { error: "Nobody has clicked yet" };
  const list = await createListOf({
    workspaceId: workspace.id,
    userId: workspace.userId,
    name: `Clicked in ${campaign.name}`,
    description: `People who clicked a link in the campaign "${campaign.name}"`.slice(0, 300),
    contactIds: clicked.map((c) => c.contactId as string),
  });
  revalidatePath("/lists");
  redirect(`/lists/${list.id}`);
}
