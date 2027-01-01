import "server-only";
import { and, asc, eq } from "drizzle-orm";

import { appUrl } from "@/lib/app-url";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { activities, emailSends, mailboxes, quotes } from "@/lib/db/schema";
import { escapeHtml } from "@/lib/email/merge";
import { sendEmail } from "@/lib/email/outbound";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { formatMoneyExact } from "@/lib/format";

type Actor = { workspaceId: string; userId: string; via: "web" | "mcp" };
type Quote = typeof quotes.$inferSelect;
export type QuoteEmail = {
  toName: string | null;
  toEmail: string;
  contactId: string | null;
  subject: string;
  message: string;
};

/**
 * Emails a draft to the client from the sender's own mailbox.
 *
 * The quote is marked as sent first, so that two people sending it at once
 * cannot email the client twice, and so that the link works when it arrives.
 * If the email does not go, the quote is put back to a draft.
 */
export async function emailQuote(
  actor: Actor,
  quoteId: string,
  email: QuoteEmail,
): Promise<{ quote: Quote } | { error: string }> {
  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, actor.workspaceId), eq(mailboxes.userId, actor.userId)))
    .orderBy(asc(mailboxes.createdAt))
    .limit(1);
  const transport = mailbox && (await getMailboxTransport(actor.workspaceId, mailbox.id));
  if (!transport) {
    return {
      error: "Your mailbox is not connected, so the CRM cannot send this for you. Connect it in Settings, Connections.",
    };
  }

  const isThis = and(eq(quotes.id, quoteId), eq(quotes.workspaceId, actor.workspaceId));
  const [quote] = await db
    .update(quotes)
    .set({
      status: "sent",
      sentAt: new Date(),
      recipientName: email.toName,
      recipientEmail: email.toEmail,
      updatedAt: new Date(),
    })
    .where(and(isThis, eq(quotes.status, "draft")))
    .returning();
  if (!quote) return { error: "Only a draft can be sent, and this quote is not one any more." };

  const link = escapeHtml(appUrl(`/q/${quote.publicToken}`));
  const result = await sendEmail(
    {
      workspaceId: actor.workspaceId,
      kind: "direct",
      toEmail: email.toEmail,
      contactId: email.contactId,
      subject: email.subject,
      bodyHtml:
        `<p>${escapeHtml(email.message).replaceAll("\n", "<br>")}</p>` +
        `<p><a href="${link}">View quote ${escapeHtml(quote.quoteNumber)}</a></p>${mailbox.signatureHtml ?? ""}`,
      merge: {},
      // The quote's own page says when it has been opened.
      trackOpens: false,
      trackClicks: false,
      sentBy: actor.userId,
      mailboxId: mailbox.id,
    },
    transport,
  );

  if (result.status !== "sent") {
    await db.transaction(async (tx) => {
      await tx
        .update(emailSends)
        .set({ status: "failed" })
        .where(and(eq(emailSends.id, result.sendId), eq(emailSends.status, "queued")));
      await tx
        .update(quotes)
        .set({ status: "draft", sentAt: null, recipientName: null, recipientEmail: null })
        .where(and(isThis, eq(quotes.status, "sent")));
    });
    const why = "error" in result ? result.error : "Sending failed";
    return { error: `The email did not go, so the quote is still a draft. ${why}` };
  }

  const total = formatMoneyExact(quote.totalPence, quote.currency);
  const to = [email.toName, email.toEmail].filter(Boolean).join(", ");
  await db.transaction(async (tx) => {
    await tx.insert(activities).values({
      workspaceId: actor.workspaceId,
      type: "quote_sent",
      source: actor.via === "mcp" ? "mcp" : "manual",
      subjectType: "deal",
      subjectId: quote.dealId,
      subject: `Sent quote ${quote.quoteNumber} for ${total}`,
      body: `Emailed from ${mailbox.email}\nTo ${to}`,
      createdBy: actor.userId,
    });
    await audit(
      {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        via: actor.via,
        action: "quote.send",
        entityType: "quote",
        entityId: quote.id,
        summary: `Sent quote ${quote.quoteNumber} for ${total} to ${to}`,
      },
      tx,
    );
  });
  return { quote };
}
