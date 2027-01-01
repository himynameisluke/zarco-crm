import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import {
  contacts,
  deals,
  emailMessages,
  emailSends,
  emailThreads,
  organizations,
  type EmailAddress,
} from "@/lib/db/schema";
import { GraphClient } from "@/lib/microsoft/graph";
import type { GraphMessage } from "@/lib/microsoft/message";
import { displayNameFromEmail } from "@/lib/workspace/members";

import { cleanAddress } from "./addresses";
import { emptyFields, quoteHtml, type ReplyMode } from "./compose";
import { isUs } from "./matching";
import { MERGE_FIELDS, unknownMergeFields, type MergeData } from "./merge";
import { stripTracking } from "./message-view";
import { sendEmail, type DeliverOptions } from "./outbound";
import { addPeopleAsGuessed } from "./people";
import { isPrivate } from "./private";
import { keptPrivate } from "./private-list";
import { findSuppressed } from "./suppressions";
import { sanitizeIncoming } from "./sanitize";
import { loadDirectory, loadUs } from "./threads";
import { getMailboxTransport, getMyMailbox, type MyMailbox } from "./transports/mailbox";

// Sending an email that a person has written, from their own mailbox.

type Who = { workspaceId: string; userId: string };

export type OutgoingMessage = {
  to: EmailAddress[];
  cc: EmailAddress[];
  bcc: EmailAddress[];
  subject: string;
  bodyHtml: string;
  withSignature: boolean;
  track: boolean;
  dealId: string | null;
  addToContacts: boolean;
  answering: { mode: ReplyMode; messageId: string } | null;
};

export type SendOutcome =
  | { status: "sent"; threadId: string | null }
  | { status: "error"; error: string }
  /** Nothing was sent: these look like mistakes. Ask, then send with `confirmed`. */
  | { status: "check"; warnings: string[] };

/** What to put in the merge fields for somebody. */
export async function mergeDataFor(who: Who, email: string, mailbox: MyMailbox | null): Promise<MergeData> {
  const [c] = await db
    .select({
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      title: contacts.title,
      company: organizations.name,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.workspaceId, who.workspaceId), sql`lower(${contacts.email}) = ${cleanAddress(email)}`))
    .orderBy(asc(contacts.createdAt))
    .limit(1);
  return {
    first_name: c?.firstName ?? null,
    last_name: c?.lastName ?? null,
    full_name: [c?.firstName, c?.lastName].filter(Boolean).join(" ") || null,
    title: c?.title ?? null,
    company: c?.company ?? null,
    sender_name: mailbox ? mailbox.displayName || displayNameFromEmail(mailbox.email) : null,
  };
}

/** The contacts behind some addresses, by address. */
export async function contactsByEmail(workspaceId: string, emails: string[]) {
  const wanted = [...new Set(emails.map(cleanAddress))];
  if (wanted.length === 0) return new Map<string, { id: string; name: string }>();
  const rows = await db
    .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), inArray(sql`lower(${contacts.email})`, wanted)))
    .orderBy(sql`${contacts.createdAt} desc`);
  // The oldest wins, as it does in the sync.
  return new Map(rows.map((r) => [cleanAddress(r.email ?? ""), { id: r.id, name: contactName(r) }]));
}

export type Recipient = EmailAddress & {
  /** Somebody in the CRM, somebody at a company in the CRM, a colleague, or an address we know nothing of. */
  kind: "contact" | "company" | "colleague" | "unknown";
  detail?: string;
};

/** Who some addresses belong to, in the same order. */
export async function identify(workspaceId: string, addresses: EmailAddress[]): Promise<Recipient[]> {
  const emails = addresses.map((a) => a.email);
  const [known, us, directory] = await Promise.all([
    contactsByEmail(workspaceId, emails),
    loadUs(workspaceId),
    loadDirectory(workspaceId, emails),
  ]);
  return addresses.map((a) => {
    const email = cleanAddress(a.email);
    const contact = known.get(email);
    if (contact) return { email, name: contact.name, kind: "contact" };
    const kind = isUs(us, email) ? "colleague" : directory.companyFor(email) ? "company" : "unknown";
    return { email, name: a.name ?? null, kind };
  });
}

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));

/** Things that are probably a mistake, in the writer's words. */
async function findWarnings(who: Who, message: OutgoingMessage, data: MergeData): Promise<string[]> {
  const warnings: string[] = [];
  if (!message.subject.trim()) warnings.push("There is no subject.");
  const unknown = unknownMergeFields(message.subject, message.bodyHtml);
  if (unknown.length > 0) {
    warnings.push(`${list(unknown.map((f) => `{{${f}}}`))} ${unknown.length === 1 ? "is not a field" : "are not fields"} we know, and will be sent as it is written.`);
  }
  const empty = emptyFields(data, message.subject, message.bodyHtml);
  if (empty.length > 0) {
    const labels = empty.map((key) => `“${MERGE_FIELDS.find((f) => f.key === key)?.label ?? key}”`);
    warnings.push(`We have nothing to put in ${list(labels)} for ${message.to[0].name || message.to[0].email}, so there will be a gap.`);
  }
  const everyone = [...message.to, ...message.cc, ...message.bcc].map((a) => cleanAddress(a.email));
  const suppressed = [...(await findSuppressed(who.workspaceId, everyone))];
  const bounced = suppressed.filter(([, reason]) => reason === "bounced").map(([email]) => email);
  const optedOut = suppressed.filter(([, reason]) => reason !== "bounced").map(([email]) => email);
  if (bounced.length > 0) warnings.push(`The last email to ${list(bounced)} bounced.`);
  // You may still answer somebody by hand. It is marketing they said no to.
  if (optedOut.length > 0) {
    warnings.push(`${list(optedOut)} ${optedOut.length === 1 ? "has" : "have"} opted out of marketing. Only write about something they asked you.`);
  }
  return warnings;
}

/** The message being answered or passed on, and how to do it from this mailbox. */
async function originalFor(who: Who, mailbox: MyMailbox, answering: NonNullable<OutgoingMessage["answering"]>) {
  const [original] = await db
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.id, answering.messageId), eq(emailMessages.workspaceId, who.workspaceId)));
  if (!original) return null;
  const providerId = await inMailbox(mailbox.id, original);
  const html = sanitizeIncoming(stripTracking(original.bodyHtml ?? ""), { images: true }).html || `<p>${original.snippet ?? ""}</p>`;
  const options: DeliverOptions = {
    quotedHtml: quoteHtml(original, html),
    ...(answering.mode === "forward" ? { forwardProviderMessageId: providerId } : { replyToProviderMessageId: providerId }),
  };
  return { threadId: original.mailboxId === mailbox.id ? original.threadId : null, options };
}

/** Microsoft's id for this person's own copy of a message, if they have one. A colleague's copy has another id. */
async function inMailbox(mailboxId: string, message: typeof emailMessages.$inferSelect): Promise<string | null> {
  if (message.mailboxId === mailboxId) return message.providerMessageId;
  if (!message.internetMessageId) return null;
  const [copy] = await db
    .select({ id: emailMessages.providerMessageId })
    .from(emailMessages)
    .where(and(eq(emailMessages.mailboxId, mailboxId), eq(emailMessages.internetMessageId, message.internetMessageId)));
  if (copy) return copy.id;
  const found = await new GraphClient(mailboxId, Date.now() + 8_000)
    .get<{ value: { id: string }[] }>("/me/messages", {
      query: { $filter: `internetMessageId eq '${message.internetMessageId.replaceAll("'", "''")}'`, $select: "id" },
    })
    .catch(() => null);
  return found?.value[0]?.id ?? null;
}

/** Where a sender asked for answers to go, if not to the address they wrote from. We do not keep it, so ask Microsoft. */
export async function replyToOf(message: typeof emailMessages.$inferSelect): Promise<EmailAddress[]> {
  const found = await new GraphClient(message.mailboxId, Date.now() + 5_000)
    .get<GraphMessage>(`/me/messages/${encodeURIComponent(message.providerMessageId)}`, { query: { $select: "replyTo" } })
    .catch(() => null);
  return (found?.replyTo ?? []).flatMap(({ emailAddress: a }) =>
    a?.address ? [{ email: cleanAddress(a.address), name: a.name ?? null }] : [],
  );
}

export async function sendMessage(who: Who, message: OutgoingMessage, confirmed: boolean): Promise<SendOutcome> {
  const error = (text: string): SendOutcome => ({ status: "error", error: text });
  const mailbox = await getMyMailbox(who.workspaceId, who.userId);
  const transport = mailbox && (await getMailboxTransport(who.workspaceId, mailbox.id));
  if (!mailbox || !transport) return error("Your mailbox is not connected. Connect it in Settings, Connections. What you wrote is kept.");

  const kept = [...message.to, ...message.cc, ...message.bcc].find((a) => isPrivate(mailbox.privateAddresses, a.email));
  if (kept) return error(keptPrivate(kept.email));
  const data = await mergeDataFor(who, message.to[0].email, mailbox);
  if (!confirmed) {
    const warnings = await findWarnings(who, message, data);
    if (warnings.length > 0) return { status: "check", warnings };
  }
  const original = message.answering ? await originalFor(who, mailbox, message.answering) : null;
  if (message.answering && !original) return error("The email you are answering is no longer in the CRM.");

  if (message.addToContacts) {
    const strangers = (await identify(who.workspaceId, message.to)).filter((a) => a.kind === "unknown");
    await addPeopleAsGuessed(who, strangers.map((a) => ({ email: a.email, name: a.name ?? null })));
  }
  const [first, ...alsoTo] = message.to;
  const contact = (await contactsByEmail(who.workspaceId, [first.email])).get(cleanAddress(first.email));
  const signature = message.withSignature && mailbox.signatureHtml ? `<br>${mailbox.signatureHtml}` : "";

  const result = await sendEmail(
    {
      workspaceId: who.workspaceId,
      kind: "direct",
      toEmail: first.email,
      contactId: contact?.id ?? null,
      subject: message.subject,
      bodyHtml: message.bodyHtml + signature,
      merge: data,
      trackOpens: message.track,
      trackClicks: message.track,
      sentBy: who.userId,
      mailboxId: mailbox.id,
      threadId: original?.threadId ?? null,
    },
    transport,
    { alsoTo, cc: message.cc, bcc: message.bcc, ...original?.options },
  );
  if (result.status !== "sent") {
    // The writer has it in front of them to try again, so nothing may pick it up later.
    await db
      .update(emailSends)
      .set({ status: "failed" })
      .where(and(eq(emailSends.id, result.sendId), eq(emailSends.status, "queued")));
    if (result.status === "failed" && result.unsure) return error(result.error);
    const why = "error" in result ? result.error : "";
    return error(["It was not sent.", why, result.status === "retry" ? "Try again in a few minutes." : ""].filter(Boolean).join(" "));
  }

  const [send] = await db.select({ threadId: emailSends.threadId }).from(emailSends).where(eq(emailSends.id, result.sendId));
  const threadId = send?.threadId ?? null;
  if (threadId && message.dealId) {
    await db.update(emailThreads).set({ dealId: message.dealId }).where(eq(emailThreads.id, threadId));
  }
  if (message.dealId) {
    await db
      .update(deals)
      .set({ lastActivityAt: new Date() })
      .where(and(eq(deals.id, message.dealId), eq(deals.workspaceId, who.workspaceId)));
  }
  await audit({
    workspaceId: who.workspaceId,
    actorId: who.userId,
    via: "web",
    action: "email.sent",
    entityType: "email",
    entityId: result.sendId,
    summary: `Emailed ${list([...message.to, ...message.cc, ...message.bcc].map((a) => cleanAddress(a.email)))}: ${message.subject}`,
  });
  return { status: "sent", threadId };
}
