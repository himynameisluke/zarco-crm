import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { appUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { emailSends, mailboxes } from "@/lib/db/schema";
import { escapeHtml } from "@/lib/email/merge";
import { sendEmail } from "@/lib/email/outbound";
import { isPrivate } from "@/lib/email/private";
import { keptPrivate, privateList } from "@/lib/email/private-list";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";

import { publishQuote, recordSent, unpublishQuote, type Actor, type Quote, type Refusal } from "./writes";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The client's link. It does nothing until the quote has been sent. */
export const quoteLink = (publicToken: string) => appUrl(`/q/${publicToken}`);

export const NO_MAILBOX =
  "Your mailbox is not connected, so the CRM cannot send this for you. Connect it in Settings, Connections.";

/** The signed-in person's own mailbox, if it is ready to send. A paused one is: pausing only stops what comes in. */
export async function findMailbox(workspaceId: string, userId: string) {
  const [mailbox] = await db
    .select({
      id: mailboxes.id,
      email: mailboxes.email,
      displayName: mailboxes.displayName,
      signatureHtml: mailboxes.signatureHtml,
    })
    .from(mailboxes)
    .where(
      and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, userId), inArray(mailboxes.status, ["active", "paused"])),
    )
    .limit(1);
  return mailbox ?? null;
}

export type QuoteEmail = {
  toName: string | null;
  toEmail: string;
  contactId: string | null;
  subject: string;
  message: string;
};

/** The message as typed, then a button to the quote, then the sender's signature. */
export function quoteEmailHtml(message: string, link: string, label: string, signatureHtml: string | null): string {
  const paragraphs = message
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replaceAll("\n", "<br>")}</p>`)
    .join("");
  const href = escapeHtml(link);
  return (
    `${paragraphs}<p><a href="${href}" style="display:inline-block;padding:11px 18px;border-radius:10px;` +
    `background-color:#ffc72e;color:#2b1b0e;font-weight:600;text-decoration:none">${escapeHtml(label)}</a></p>` +
    `<p style="font-size:13px;color:#6a5644">Or open this link: <a href="${href}">${href}</a></p>${signatureHtml ?? ""}`
  );
}

/**
 * Emails a draft to the client from the sender's own mailbox.
 *
 * The quote is marked as sent first, so that two people pressing Send at once
 * cannot email the client twice, and so that the link works when it arrives.
 * If the email does not go, the quote is put back to a draft. If nobody knows
 * whether it went, the quote stays live, since the client may be looking at it,
 * and `unsure` says what to check.
 */
export async function emailQuote(
  actor: Actor,
  quoteId: string,
  email: QuoteEmail,
): Promise<{ quote: Quote; unsure?: string } | Refusal> {
  const mailbox = await findMailbox(actor.workspaceId, actor.userId);
  const transport = mailbox && (await getMailboxTransport(actor.workspaceId, mailbox.id));
  if (!mailbox || !transport) return { error: NO_MAILBOX };
  if (isPrivate(await privateList(mailbox.id), email.toEmail)) return { error: keptPrivate(email.toEmail) };

  const published = await db.transaction((tx) =>
    publishQuote(tx, actor, quoteId, { name: email.toName, email: email.toEmail }),
  );
  if ("error" in published) return published;
  const { quote } = published;

  const result = await sendEmail(
    {
      workspaceId: actor.workspaceId,
      kind: "direct",
      toEmail: email.toEmail,
      contactId: email.contactId,
      subject: email.subject,
      bodyHtml: quoteEmailHtml(
        email.message,
        quoteLink(quote.publicToken),
        `View quote ${quote.quoteNumber}`,
        mailbox.signatureHtml,
      ),
      // Its braces are the client's own words, not fields to fill in.
      merge: null,
      // The quote's own page says when it has been opened.
      trackOpens: false,
      trackClicks: false,
      sentBy: actor.userId,
      mailboxId: mailbox.id,
    },
    transport,
  ).catch((error: unknown) => {
    // It can have gone and then failed to be saved.
    console.error("could not tell whether a quote was sent", quote.id, error);
    return { status: "failed" as const, error: "", sendId: null, unsure: true };
  });

  const { sendId } = result;
  // So that nothing picks it up later and sends it again, or sends a link to a draft.
  const giveUp = (tx: Tx) =>
    sendId
      ? tx.update(emailSends).set({ status: "failed" }).where(and(eq(emailSends.id, sendId), eq(emailSends.status, "queued")))
      : undefined;

  if (result.status === "sent") {
    await db.transaction((tx) => recordSent(tx, actor, quote, `Emailed from ${mailbox.email}`));
    return { quote };
  }
  if (result.status === "skipped" || result.unsure) {
    await db.transaction(async (tx) => {
      await giveUp(tx);
      await recordSent(tx, actor, quote, `Emailed from ${mailbox.email}, which did not confirm that it went`);
    });
    return { quote, unsure: `Your mailbox did not confirm that ${quote.quoteNumber} went. Look in its Sent folder. The client's link works, so if it is not there you can copy the link and send it yourself.` };
  }
  await db.transaction(async (tx) => {
    await giveUp(tx);
    await unpublishQuote(tx, published);
  });
  return { error: `The email did not go, so the quote is still a draft. ${result.error}` };
}
