import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, emailSends, mailboxes } from "@/lib/db/schema";
import { escapeHtml } from "@/lib/email/merge";
import { sendEmail } from "@/lib/email/outbound";
import { isPrivate } from "@/lib/email/private";
import { keptPrivate, privateList } from "@/lib/email/private-list";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { rateLimit } from "@/lib/rate-limit";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

// Email an assistant sends for somebody. It always leaves from that person's
// own mailbox, so the answer comes back to them, and only once an admin has
// switched it on: words in an email from outside could talk an assistant into it.

export const MAX_RECIPIENTS = 50;
/** Microsoft allows four requests at once to one mailbox. */
const AT_ONCE = 4;
const PER_HOUR = 30;

type Refusal = { error: string; message: string };
type Person = { workspaceId: string; userId: string };

/** Why nothing can be sent for this person now, for the assistant to pass on. Null when it can. */
export async function whyItMayNotSend({ workspaceId, userId }: Person): Promise<Refusal | null> {
  const settings = await getWorkspaceSettings(workspaceId);
  if (!settings.assistantMaySend) {
    return {
      error: "sending_is_off",
      message:
        "Nothing was sent. This workspace does not let assistants send email or quotes. An admin can allow it in the CRM under Settings, AI access. Until then, give the user the text to send themselves.",
    };
  }
  const limit = await rateLimit(`mcp-send:${userId}`, { limit: PER_HOUR, windowSeconds: 3600 });
  if (!limit.ok) {
    return {
      error: "too_many_sends",
      message: `Nothing was sent. An assistant can send ${PER_HOUR} times an hour. Try again in ${Math.ceil(limit.retryAfter / 60)} min.`,
    };
  }
  return null;
}

async function findMailbox({ workspaceId, userId }: Person) {
  const boxes = await db
    .select({ id: mailboxes.id, email: mailboxes.email, signatureHtml: mailboxes.signatureHtml })
    .from(mailboxes)
    .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, userId)))
    .orderBy(asc(mailboxes.createdAt));
  for (const box of boxes) {
    const transport = await getMailboxTransport(workspaceId, box.id);
    if (transport) return { box, transport };
  }
  return null;
}

/** Plain text as the paragraphs of an email. */
function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p.trim()).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

export type Delivery = { from: string; sent: string[]; failed: { to: string; reason: string }[] };

/**
 * Sends each person a copy of their own, so that nobody is shown anybody
 * else's address and each email goes on the right contact's timeline.
 */
export async function sendForAssistant(
  person: Person,
  email: { to: string[]; subject: string; body: string; contactId?: string },
): Promise<Delivery | Refusal> {
  const mailbox = await findMailbox(person);
  if (!mailbox) {
    return {
      error: "no_mailbox",
      message:
        "Nothing was sent. The connected person's mailbox is not connected to the CRM. They can connect it under Settings, Connections.",
    };
  }
  const { box, transport } = mailbox;
  const addresses = [...new Set(email.to.map((a) => a.trim().toLowerCase()))];
  const known = await db
    .select({ id: contacts.id, email: sql<string>`lower(${contacts.email})` })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, person.workspaceId), inArray(sql`lower(${contacts.email})`, addresses)));
  const contactFor = (address: string) =>
    (addresses.length === 1 && email.contactId) || known.find((c) => c.email === address)?.id;

  const delivery: Delivery = { from: box.email, sent: [], failed: [] };
  const kept = await privateList(box.id);
  const sendOne = async (address: string) => {
    if (isPrivate(kept, address)) {
      delivery.failed.push({ to: address, reason: keptPrivate(address) });
      return;
    }
    const result = await sendEmail(
      {
        workspaceId: person.workspaceId,
        kind: "direct",
        toEmail: address,
        contactId: contactFor(address) ?? null,
        subject: email.subject,
        bodyHtml: paragraphs(email.body) + (box.signatureHtml ?? ""),
        merge: {},
        trackOpens: false,
        trackClicks: false,
        sentBy: person.userId,
        mailboxId: box.id,
      },
      transport,
    );
    if (result.status === "sent") {
      delivery.sent.push(address);
      return;
    }
    // The assistant is told it did not go, so nothing may send it later.
    await db
      .update(emailSends)
      .set({ status: "failed" })
      .where(and(eq(emailSends.id, result.sendId), eq(emailSends.status, "queued")));
    delivery.failed.push({ to: address, reason: "error" in result ? result.error : "It was not sent" });
  };
  for (let i = 0; i < addresses.length; i += AT_ONCE) {
    await Promise.all(addresses.slice(i, i + AT_ONCE).map(sendOne));
  }
  return delivery;
}
