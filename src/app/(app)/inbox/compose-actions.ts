"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { contactName } from "@/lib/crm/names";
import type { EntityOption } from "@/lib/crm/search";
import { db } from "@/lib/db";
import { contacts, deals, emailTemplates, organizations, type EmailAddress } from "@/lib/db/schema";
import { cleanAddress, isAddress } from "@/lib/email/addresses";
import { fillTemplate, replyRecipients, replySubject, type ReplyMode } from "@/lib/email/compose";
import { getMessage } from "@/lib/email/inbox";
import { isUs } from "@/lib/email/matching";
import { contactsByEmail, mergeDataFor, replyToOf, sendMessage, type SendOutcome } from "@/lib/email/send-mail";
import { loadUs } from "@/lib/email/threads";
import { getMyMailbox } from "@/lib/email/transports/mailbox";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail, getWorkspaceMembers } from "@/lib/workspace/members";

// What the window for writing an email asks for.

export type ComposeSetup = {
  /** Keeps one person's draft from the next to sign in on the same computer. */
  userId: string;
  mailbox: { email: string; name: string; signatureHtml: string | null } | null;
  /** Why there is no mailbox to send from. */
  problem: "none" | "reconnect" | null;
  templates: { id: string; name: string }[];
  deal: EntityOption | null;
};

export async function openComposer(dealId: string | null): Promise<ComposeSetup> {
  const workspace = await requireCurrentWorkspace();
  const [mailbox, templates, deal] = await Promise.all([
    getMyMailbox(workspace.id, workspace.userId),
    db
      .select({ id: emailTemplates.id, name: emailTemplates.name })
      .from(emailTemplates)
      .where(eq(emailTemplates.workspaceId, workspace.id))
      .orderBy(asc(emailTemplates.name)),
    dealId && isUuid(dealId)
      ? db
          .select({ id: deals.id, label: deals.name })
          .from(deals)
          .where(and(eq(deals.id, dealId), eq(deals.workspaceId, workspace.id)))
      : [],
  ]);
  const usable = mailbox && mailbox.status !== "needs_reconnect" ? mailbox : null;
  return {
    userId: workspace.userId,
    mailbox: usable && {
      email: usable.email,
      name: usable.displayName || displayNameFromEmail(usable.email),
      signatureHtml: usable.signatureHtml,
    },
    problem: usable ? null : mailbox ? "reconnect" : "none",
    templates,
    deal: deal[0] ?? null,
  };
}

export type Recipient = EmailAddress & {
  /** Somebody in the CRM, a colleague, or an address we do not know. */
  kind: "contact" | "colleague" | "unknown";
  detail?: string;
};

/** Contacts with an address, and colleagues, whose name, address or company has the text in it. */
export async function findRecipients(query: string): Promise<Recipient[]> {
  const workspace = await requireCurrentWorkspace();
  const text = query.trim().slice(0, 100);
  if (!text) return [];
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  const [people, members] = await Promise.all([
    db
      .select({
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        company: organizations.name,
      })
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .where(
        and(
          eq(contacts.workspaceId, workspace.id),
          isNotNull(contacts.email),
          or(
            sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}) ilike ${like}`,
            sql`${contacts.email} ilike ${like}`,
            sql`${organizations.name} ilike ${like}`,
          ),
        ),
      )
      .orderBy(sql`${contacts.lastContactedAt} desc nulls last`, asc(contacts.firstName))
      .limit(8),
    getWorkspaceMembers(workspace.id),
  ]);
  const wanted = text.toLowerCase();
  const colleagues = members.filter(
    (m) => m.id !== workspace.userId && m.email && `${m.name} ${m.email}`.toLowerCase().includes(wanted),
  );
  const found: Recipient[] = [
    ...people.map((p): Recipient => ({
      email: cleanAddress(p.email as string),
      name: contactName(p),
      kind: "contact",
      detail: p.company ?? undefined,
    })),
    ...colleagues.map((m): Recipient => ({ email: cleanAddress(m.email as string), name: m.name, kind: "colleague", detail: "Colleague" })),
  ];
  // "Sam" means Sam before it means Samira.
  const rank = (r: Recipient) => {
    const name = (r.name ?? "").toLowerCase();
    return r.email === wanted || name.split(/\s+/).includes(wanted) ? 0 : name.startsWith(wanted) || r.email.startsWith(wanted) ? 1 : 2;
  };
  return found.sort((a, b) => rank(a) - rank(b));
}

/** Who some typed addresses belong to. */
export async function recognise(addresses: EmailAddress[]): Promise<Recipient[]> {
  const workspace = await requireCurrentWorkspace();
  const asked = addresses.slice(0, 100).filter((a) => isAddress(a.email));
  const [known, us] = await Promise.all([contactsByEmail(workspace.id, asked.map((a) => a.email)), loadUs(workspace.id)]);
  return asked.map((a) => {
    const email = cleanAddress(a.email);
    const contact = known.get(email);
    if (contact) return { email, name: contact.name, kind: "contact" };
    return { email, name: a.name ?? null, kind: isUs(us, email) ? "colleague" : "unknown" };
  });
}

/** A template with the recipient's details filled in. */
export async function filledTemplate(
  templateId: string,
  toEmail: string | null,
): Promise<{ subject: string; bodyHtml: string } | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  const [template] = isUuid(templateId)
    ? await db
        .select()
        .from(emailTemplates)
        .where(and(eq(emailTemplates.id, templateId), eq(emailTemplates.workspaceId, workspace.id)))
    : [];
  if (!template) return { error: "That template has been deleted." };
  if (!toEmail) return { subject: template.subject, bodyHtml: template.bodyHtml };
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  const mailbox = await getMyMailbox(workspace.id, workspace.userId);
  return fillTemplate(template, await mergeDataFor(who, toEmail, mailbox));
}

const person = z.object({ email: z.string().refine(isAddress, "That is not an email address"), name: z.string().max(200).nullish() });
const people = z.array(person).max(100, "Send to at most 100 people at once. For more, use a campaign.");

const messageSchema = z
  .object({
    to: people.min(1, "Choose who it is to"),
    cc: people,
    bcc: people,
    subject: z.string().max(500, "Keep the subject under 500 characters"),
    bodyHtml: z.string().max(500_000, "This email is too long to send"),
    withSignature: z.boolean(),
    track: z.boolean(),
    dealId: z.uuid().nullable(),
    addToContacts: z.boolean(),
    answering: z.object({ mode: z.enum(["reply", "replyAll", "forward"]), messageId: z.uuid() }).nullable(),
  })
  // A forward can speak for itself.
  .refine((m) => m.bodyHtml.trim() !== "" || m.answering?.mode === "forward", "Write something first");
export type ComposedMessage = z.input<typeof messageSchema>;

/** Sends what was written. Things that look like a mistake come back as warnings first, unless `confirmed`. */
export async function sendComposed(message: ComposedMessage, confirmed: boolean): Promise<SendOutcome> {
  const workspace = await requireCurrentWorkspace();
  const parsed = messageSchema.safeParse(message);
  if (!parsed.success) return { status: "error", error: parsed.error.issues[0].message };
  const { dealId } = parsed.data;
  if (dealId && !(await entityInWorkspace("deal", dealId, workspace.id))) {
    return { status: "error", error: "That deal no longer exists. Choose another, or none." };
  }
  const outcome = await sendMessage({ workspaceId: workspace.id, userId: workspace.userId }, parsed.data, confirmed);
  if (outcome.status === "sent") revalidatePath("/", "layout");
  return outcome;
}

export type Answer = { to: Recipient[]; cc: Recipient[]; subject: string };

/** Who an answer goes to, and its subject. Null if the email is no longer there. */
export async function startAnswer(messageId: string, mode: ReplyMode): Promise<Answer | null> {
  const workspace = await requireCurrentWorkspace();
  const message = isUuid(messageId) ? await getMessage(workspace.id, messageId) : null;
  if (!message) return null;
  const [mailbox, user] = await Promise.all([getMyMailbox(workspace.id, workspace.userId), requireUser()]);
  const wantsReplyTo = mode !== "forward" && message.direction === "in";
  const { to, cc } = replyRecipients(
    message,
    mode,
    mailbox?.email ?? user.email ?? "",
    wantsReplyTo ? await replyToOf(message) : [],
  );
  const [knownTo, knownCc] = await Promise.all([recognise(to), recognise(cc)]);
  return { to: knownTo, cc: knownCc, subject: replySubject(message.subject, mode) };
}
