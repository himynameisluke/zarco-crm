import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";

import { randomToken } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { activities, contacts, emailSends, organizations, type EmailAddress } from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { escapeHtml, mergeHtml, mergeSubject, type MergeData } from "./merge";
import { htmlToText, sanitizeOutgoing, snippetOf } from "./sanitize";
import { findSuppressed, normaliseEmail } from "./suppressions";
import { oneClickUnsubscribeUrl, openPixelUrl, trackLinks, unsubscribeUrl } from "./tracking";
import type { EmailTransport, SendResult } from "./transport";

// Every email the CRM sends goes through these two steps:
//
//   createSend()   writes the email_sends row: who, what, and the tracking token
//   deliverSend()  claims that row, adds tracking, and hands it to a transport
//
// They are separate so a campaign can queue thousands of rows in one request
// and let the background job deliver them. For a single email, sendEmail()
// does both.

export type SendKind = "direct" | "campaign" | "sequence";

export type NewSend = {
  workspaceId: string;
  kind: SendKind;
  toEmail: string;
  contactId?: string | null;
  /** With merge fields still in them. */
  subject: string;
  bodyHtml: string;
  merge: MergeData;
  trackOpens: boolean;
  trackClicks: boolean;
  sentBy?: string | null;
  mailboxId?: string | null;
  campaignId?: string | null;
  enrollmentId?: string | null;
  sequenceStep?: number | null;
  threadId?: string | null;
};

/** The row for a new email, with its merge fields filled in and its HTML made safe. */
export function buildSendRow(send: NewSend): typeof emailSends.$inferInsert {
  return {
    workspaceId: send.workspaceId,
    kind: send.kind,
    toEmail: normaliseEmail(send.toEmail),
    contactId: send.contactId ?? null,
    subject: mergeSubject(send.subject, send.merge).slice(0, 500) || "(no subject)",
    bodyHtml: mergeHtml(sanitizeOutgoing(send.bodyHtml), send.merge),
    trackingToken: randomToken(),
    trackOpens: send.trackOpens,
    trackClicks: send.trackClicks,
    sentBy: send.sentBy ?? null,
    mailboxId: send.mailboxId ?? null,
    campaignId: send.campaignId ?? null,
    enrollmentId: send.enrollmentId ?? null,
    sequenceStep: send.sequenceStep ?? null,
    threadId: send.threadId ?? null,
  };
}

export async function createSend(send: NewSend): Promise<string> {
  const [row] = await db.insert(emailSends).values(buildSendRow(send)).returning({ id: emailSends.id });
  return row.id;
}

export type DeliverOptions = {
  from?: EmailAddress;
  /** More people in To, beside the one the send is for. */
  alsoTo?: EmailAddress[];
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  replyTo?: string | null;
  previewText?: string | null;
  replyToProviderMessageId?: string | null;
  forwardProviderMessageId?: string | null;
  quotedHtml?: string | null;
};

export type DeliverResult =
  | { status: "sent"; result: Extract<SendResult, { ok: true }> }
  | { status: "failed"; error: string }
  | { status: "retry"; error: string }
  | { status: "skipped" };

const MAX_ATTEMPTS = 4;
/** After this long a claim is taken to be from a worker that died. */
const CLAIM_MINUTES = 10;

/**
 * Sends one queued row. Safe to call from several workers: only the one that
 * claims the row sends it, the rest get "skipped".
 *
 * If a worker dies between sending and saving, nobody knows whether the email
 * went. An idempotent transport is simply asked again. For the others the row
 * is marked failed rather than risk sending twice.
 */
export async function deliverSend(
  sendId: string,
  transport: EmailTransport,
  options: DeliverOptions = {},
): Promise<DeliverResult> {
  const stale = sql`${emailSends.claimedAt} < now() - make_interval(mins => ${CLAIM_MINUTES})`;
  if (!transport.idempotent) {
    await db
      .update(emailSends)
      .set({ status: "failed", failureReason: "Interrupted while sending. Check the Sent folder before trying again." })
      .where(and(eq(emailSends.id, sendId), eq(emailSends.status, "queued"), stale));
  }
  const [send] = await db
    .update(emailSends)
    .set({ claimedAt: new Date(), attempts: sql`${emailSends.attempts} + 1` })
    .where(
      and(
        eq(emailSends.id, sendId),
        eq(emailSends.status, "queued"),
        sql`(${isNull(emailSends.claimedAt)} or ${stale})`,
      ),
    )
    .returning();
  if (!send) return { status: "skipped" };

  const marketing = send.kind !== "direct";
  // Checked at the last moment: someone can opt out after the row was queued.
  if (marketing) {
    const reason = (await findSuppressed(send.workspaceId, [send.toEmail])).get(send.toEmail);
    if (reason) {
      await fail(send.id, `Not sent: ${reason}`);
      return { status: "failed", error: `This address is opted out (${reason})` };
    }
  }

  const token = send.trackingToken ?? "";
  const footer = marketing ? await marketingFooter(send.workspaceId, token) : { html: "", text: "" };
  const body = send.trackClicks ? trackLinks(send.bodyHtml, token) : send.bodyHtml;
  const html = wrapHtml({
    preview: options.previewText,
    body: body + footer.html,
    pixel: send.trackOpens ? openPixelUrl(token) : null,
  });

  let result: SendResult;
  try {
    result = await transport.send(
      {
        from: options.from ?? transport.defaultFrom,
        to: [{ email: send.toEmail, name: await contactName(send.contactId) }, ...(options.alsoTo ?? [])],
        cc: options.cc,
        bcc: options.bcc,
        replyTo: options.replyTo,
        subject: send.subject,
        html,
        text: htmlToText(send.bodyHtml) + footer.text,
        headers: marketing
          ? {
              "List-Unsubscribe": `<${oneClickUnsubscribeUrl(token)}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            }
          : undefined,
        replyToProviderMessageId: options.replyToProviderMessageId,
        forwardProviderMessageId: options.forwardProviderMessageId,
        quotedHtml: options.quotedHtml,
      },
      { idempotencyKey: send.id },
    );
  } catch (error) {
    // Thrown, not returned: the request may or may not have got through.
    result = {
      ok: false,
      error: error instanceof Error ? error.message : "Sending failed",
      retryable: transport.idempotent,
    };
  }

  if (!result.ok) {
    if (result.retryable && send.attempts < MAX_ATTEMPTS) {
      await db
        .update(emailSends)
        .set({ claimedAt: null, failureReason: result.error.slice(0, 500) })
        .where(eq(emailSends.id, send.id));
      return { status: "retry", error: result.error };
    }
    await fail(send.id, result.error);
    return { status: "failed", error: result.error };
  }

  const sentAt = new Date();
  await db
    .update(emailSends)
    .set({
      status: "sent",
      sentAt,
      failureReason: null,
      resendMessageId: transport.name === "resend" ? (result.providerMessageId ?? null) : null,
      internetMessageId: result.internetMessageId ?? null,
    })
    .where(eq(emailSends.id, send.id));
  if (send.contactId) await logSent(send, sentAt);
  return { status: "sent", result };
}

/** Writes and delivers one email now. */
export async function sendEmail(
  send: NewSend,
  transport: EmailTransport,
  options: DeliverOptions = {},
): Promise<DeliverResult & { sendId: string }> {
  const sendId = await createSend(send);
  return { ...(await deliverSend(sendId, transport, options)), sendId };
}

async function fail(sendId: string, reason: string) {
  await db
    .update(emailSends)
    .set({ status: "failed", failureReason: reason.slice(0, 500) })
    .where(eq(emailSends.id, sendId));
}

/** Puts the email on the contact's timeline and moves their "last contacted" date. */
async function logSent(send: typeof emailSends.$inferSelect, sentAt: Date) {
  const contactId = send.contactId as string;
  await db
    .insert(activities)
    .values({
      workspaceId: send.workspaceId,
      type: "email",
      source: "system",
      subjectType: "contact",
      subjectId: contactId,
      subject: send.subject,
      body: snippetOf(htmlToText(send.bodyHtml), 400),
      metadata: { direction: "out", sendId: send.id, kind: send.kind, campaignId: send.campaignId },
      occurredAt: sentAt,
      createdBy: send.sentBy,
      externalId: `send:${send.id}`,
    })
    .onConflictDoNothing();
  const [contact] = await db
    .update(contacts)
    .set({ lastContactedAt: sentAt })
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, send.workspaceId)))
    .returning({ organizationId: contacts.organizationId });
  if (contact?.organizationId) {
    await db
      .update(organizations)
      .set({ lastContactedAt: sentAt })
      .where(eq(organizations.id, contact.organizationId));
  }
}

async function contactName(contactId: string | null): Promise<string | null> {
  if (!contactId) return null;
  const [c] = await db
    .select({ first: contacts.firstName, last: contacts.lastName })
    .from(contacts)
    .where(eq(contacts.id, contactId))
    .limit(1);
  return [c?.first, c?.last].filter(Boolean).join(" ") || null;
}

/** Who sent this and how to stop it. UK law asks for both on marketing email. */
async function marketingFooter(workspaceId: string, token: string) {
  const s = await getWorkspaceSettings(workspaceId);
  const company = [
    s.legalName,
    s.companyNumber && `Company no. ${s.companyNumber}`,
    s.registeredAddress.replace(/\s*\n\s*/g, ", "),
  ].filter(Boolean);
  const url = unsubscribeUrl(token);
  return {
    html:
      `<div style="margin-top:32px;padding-top:12px;border-top:1px solid #e5ddd3;font-size:12px;line-height:1.5;color:#7d6856">` +
      `${company.length ? `${escapeHtml(company.join(" · "))}<br>` : ""}` +
      `<a href="${escapeHtml(url)}" style="color:#7d6856">Unsubscribe</a></div>`,
    text: `\n\n--\n${company.length ? `${company.join(" · ")}\n` : ""}Unsubscribe: ${url}`,
  };
}

function wrapHtml({ preview, body, pixel }: { preview?: string | null; body: string; pixel: string | null }) {
  const hidden = preview
    ? `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>`
    : "";
  const image = pixel
    ? `<img src="${escapeHtml(pixel)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">`
    : "";
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>` +
    `<body style="margin:0;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.55;color:#2b1b0e">` +
    `${hidden}${body}${image}</body></html>`
  );
}
