import "server-only";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";

import { randomToken } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { activities, contacts, emailSends, organizations, type EmailAddress } from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { escapeHtml, mergeHtml, mergeSubject, type MergeData } from "./merge";
import { interrupted as interruptedWith } from "./outcome";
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
  /** With merge fields still in them, unless `merge` is null. */
  subject: string;
  bodyHtml: string;
  /** Null for an email that is finished already, so that "{{first_name}}" in it is left as it was written. */
  merge: MergeData | null;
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
    // Cleaned last, so that the rules hold for what goes out and not for what it was made from.
    bodyHtml: sanitizeOutgoing(mergeHtml(send.bodyHtml, send.merge)),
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
  /** The line mail apps show after the subject, with its merge fields filled in. */
  previewText?: string | null;
  replyToProviderMessageId?: string | null;
  forwardProviderMessageId?: string | null;
  quotedHtml?: string | null;
  /** A marketing email sent to ourselves to see how it looks: there is no contact, and no opt-out to respect. */
  test?: boolean;
};

export type DeliverResult =
  | { status: "sent"; result: Extract<SendResult, { ok: true }> }
  | {
      status: "failed";
      error: string;
      /** We refused to send it, rather than the provider. */
      refused?: boolean;
      /** It may have gone all the same, so nothing may send it again or say that it did not go. See outcome.ts. */
      unsure?: boolean;
    }
  | {
      status: "retry";
      error: string;
      unsure?: boolean;
      /** Set when the next email would be turned away as well. See SendResult. */
      blocked?: "limit" | "account";
      retryAfterMs?: number;
    }
  | { status: "skipped" };

const MAX_ATTEMPTS = 4;
/** After this long a claim is taken to be from a worker that died. */
const CLAIM_MINUTES = 10;
/** Providers forget idempotency keys after a day. Past this, asking again could send twice. */
const IDEMPOTENT_MINUTES = 23 * 60;

/** How every reason we ourselves give for not sending begins. */
export const NOT_SENT = "Not sent";
/** What an interrupted email used to say. Old rows still do. */
export const INTERRUPTED = "Interrupted while sending. Check the Sent folder before trying again.";

const claimOlderThan = (minutes: number) =>
  sql`${emailSends.claimedAt} < now() - make_interval(mins => ${minutes})`;

/** SQL for "waiting to be sent, and not in the hands of a worker". */
export const readyToSend = and(
  eq(emailSends.status, "queued"),
  sql`(${isNull(emailSends.claimedAt)} or ${claimOlderThan(CLAIM_MINUTES)})`,
);

/**
 * Sends one queued row. Safe to call from several workers: only the one that
 * claims the row sends it, the rest get "skipped".
 *
 * If a worker dies between sending and saving, nobody knows whether the email
 * went. An idempotent transport is simply asked again, for as long as it
 * remembers. After that, and for the others, the row is kept as unconfirmed
 * (outcome.ts) rather than risk sending twice.
 */
export async function deliverSend(
  sendId: string,
  transport: EmailTransport,
  options: DeliverOptions = {},
): Promise<DeliverResult> {
  const unknown = claimOlderThan(transport.idempotent ? IDEMPOTENT_MINUTES : CLAIM_MINUTES);
  const doubt = interruptedWith(transport.name);
  if (await holdUnconfirmed(and(eq(emailSends.id, sendId), unknown), doubt)) {
    return { status: "failed", error: doubt, unsure: true };
  }
  const [send] = await db
    .update(emailSends)
    .set({ claimedAt: new Date(), attempts: sql`${emailSends.attempts} + 1` })
    .where(and(eq(emailSends.id, sendId), readyToSend))
    .returning();
  if (!send) return { status: "skipped" };

  const marketing = send.kind !== "direct";
  // Checked at the last moment: someone can be deleted or opt out after the row was queued.
  if (marketing && !options.test) {
    const reason = send.contactId
      ? (await findSuppressed(send.workspaceId, [send.toEmail])).get(send.toEmail)
      : "contact deleted";
    if (reason) {
      const error = `${NOT_SENT}: ${reason}`;
      await fail(send.id, error);
      return { status: "failed", error, refused: true };
    }
  }

  const token = send.trackingToken ?? "";
  const footer = marketing ? await marketingFooter(send.workspaceId, token) : { html: "", text: "" };
  const html = wrapHtml({
    preview: options.previewText,
    body: (send.trackClicks ? trackLinks(send.bodyHtml, token) : send.bodyHtml) + footer.html,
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
      unsure: true,
    };
  }

  if (!result.ok) {
    const { error, blocked, unsure } = result;
    if (blocked) {
      await db
        .update(emailSends)
        .set({
          // An earlier try may have gone unanswered: then keep the time of this one.
          ...(transport.idempotent && send.attempts > 1 ? {} : { claimedAt: null }),
          attempts: sql`${emailSends.attempts} - 1`,
          failureReason: error.slice(0, 500),
        })
        .where(eq(emailSends.id, send.id));
      return { status: "retry", error, blocked, retryAfterMs: result.retryAfterMs };
    }
    if (result.retryable && send.attempts < MAX_ATTEMPTS) {
      await db
        .update(emailSends)
        .set({
          // An outage may have hidden a success. Keeping the claim leaves ten
          // minutes before the next try, and remembers when this one was.
          ...(transport.idempotent ? {} : { claimedAt: null }),
          failureReason: error.slice(0, 500),
        })
        .where(eq(emailSends.id, send.id));
      return { status: "retry", error, unsure };
    }
    // An idempotent transport can be asked again by hand, so there it is a plain failure.
    if (unsure && !transport.idempotent) await holdUnconfirmed(eq(emailSends.id, send.id), error);
    else await fail(send.id, error);
    return { status: "failed", error, unsure };
  }

  const sent = result;
  const sentAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(emailSends)
      .set({
        // A webhook can get here first and say it was delivered. Do not go back from that.
        status: sql`case when ${emailSends.status} in ('queued', 'failed') then 'sent'::email_send_status else ${emailSends.status} end`,
        sentAt,
        failureReason: sql`case when ${emailSends.status} = 'bounced' then ${emailSends.failureReason} end`,
        resendMessageId: transport.name === "resend" ? (sent.providerMessageId ?? null) : null,
        internetMessageId: sql`coalesce(${sent.internetMessageId ?? null}, ${emailSends.internetMessageId})`,
      })
      .where(eq(emailSends.id, send.id));
    if (send.contactId) await logSent(tx, send, sentAt);
  });
  return { status: "sent", result: sent };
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

/** Keeps an email that may have gone as sent, with the reason for the doubt beside it. False if it was not waiting. */
async function holdUnconfirmed(which: SQL | undefined, reason: string): Promise<boolean> {
  const rows = await db
    .update(emailSends)
    .set({ status: "sent", sentAt: sql`coalesce(${emailSends.claimedAt}, now())`, failureReason: reason })
    .where(and(which, eq(emailSends.status, "queued")))
    .returning({ id: emailSends.id });
  return rows.length > 0;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Puts the email on the contact's timeline and moves their "last contacted" date, never back. */
export async function logSent(tx: Tx, send: typeof emailSends.$inferSelect, sentAt: Date) {
  const contactId = send.contactId as string;
  await tx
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
  const [contact] = await tx
    .update(contacts)
    .set({ lastContactedAt: sql`greatest(${contacts.lastContactedAt}, ${sentAt.toISOString()}::timestamptz)` })
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, send.workspaceId)))
    .returning({ organizationId: contacts.organizationId });
  if (contact?.organizationId) {
    await tx
      .update(organizations)
      .set({ lastContactedAt: sql`greatest(${organizations.lastContactedAt}, ${sentAt.toISOString()}::timestamptz)` })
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

/** How a marketing email will look to one person, without sending or tracking anything. */
export async function previewMarketingEmail(args: {
  workspaceId: string;
  bodyHtml: string;
  previewText?: string | null;
  merge: MergeData;
}): Promise<string> {
  const footer = await marketingFooter(args.workspaceId, "preview");
  const body = sanitizeOutgoing(mergeHtml(args.bodyHtml, args.merge));
  return wrapHtml({ preview: mergeSubject(args.previewText ?? "", args.merge), body: body + footer.html, pixel: null });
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
