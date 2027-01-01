import "server-only";
import { and, asc, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  activities,
  contacts,
  dealContacts,
  deals,
  emailMessages,
  emailSends,
  emailThreads,
  mailboxes,
  organizations,
  workspaceMembers,
  authUsers,
  type EmailAddress,
} from "@/lib/db/schema";
import { baseSubject } from "@/lib/microsoft/message";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { cleanAddress, companyDomains, domainFromWebsite, domainOf } from "./addresses";
import { makeDirectory, makeUs, type Directory, type Match, type Us } from "./matching";
import { hasPrivate } from "./private";
import { holdPrivateList } from "./private-list";

// Putting messages into conversations, and conversations beside the right
// people. Used by the sync, by sending, and by the search for past mail, so
// that a message looks the same however it got here. All of it can be run
// twice with the same message and change nothing the second time.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Mailbox = typeof mailboxes.$inferSelect;

/** Everyone who counts as Zarco: logins, connected mailboxes, and the company's own website. */
export async function loadUs(workspaceId: string): Promise<Us> {
  const [members, boxes, settings] = await Promise.all([
    db
      .select({ email: authUsers.email })
      .from(workspaceMembers)
      .innerJoin(authUsers, eq(authUsers.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId)),
    db.select({ email: mailboxes.email }).from(mailboxes).where(eq(mailboxes.workspaceId, workspaceId)),
    getWorkspaceSettings(workspaceId),
  ]);
  return makeUs([...members, ...boxes].map((r) => r.email), [domainFromWebsite(settings.website)]);
}

/** The contacts and companies that could be behind these addresses. */
export async function loadDirectory(workspaceId: string, addresses: Iterable<string>): Promise<Directory> {
  const emails = [...new Set([...addresses].map(cleanAddress))].filter(Boolean);
  const domains = [...new Set(emails.flatMap((e) => companyDomains(domainOf(e))))];
  // However somebody typed it: with www, with https, in capitals, or only as the website.
  const domain = sql<string>`split_part(regexp_replace(lower(coalesce(nullif(trim(${organizations.domain}), ''),
    ${organizations.website}, '')), '^([a-z]+://)?(www\\.)?', ''), '/', 1)`;
  const [people, companies] = await Promise.all([
    emails.length === 0
      ? []
      : db
          .select({ id: contacts.id, email: sql<string>`lower(${contacts.email})`, organizationId: contacts.organizationId })
          .from(contacts)
          .where(and(eq(contacts.workspaceId, workspaceId), inArray(sql`lower(${contacts.email})`, emails)))
          .orderBy(sql`${contacts.organizationId} is null`, asc(contacts.createdAt)),
    domains.length === 0
      ? []
      : db
          .select({ id: organizations.id, domain })
          .from(organizations)
          .where(and(eq(organizations.workspaceId, workspaceId), inArray(domain, domains)))
          .orderBy(asc(organizations.createdAt)),
  ]);
  return makeDirectory(people, companies);
}

/**
 * The deal a conversation is about, when there is no doubt: the contact's only
 * open deal, or failing that their company's. Two open deals is a doubt.
 */
export async function onlyOpenDeal(
  workspaceId: string,
  { contactId, organizationId }: { contactId: string | null; organizationId: string | null },
): Promise<string | null> {
  const open = and(eq(deals.workspaceId, workspaceId), notInArray(deals.stage, ["won", "lost"]));
  const find = (about: SQL | undefined) => db.select({ id: deals.id }).from(deals).where(and(open, about)).limit(2);
  if (contactId) {
    const involved = sql`exists (select 1 from ${dealContacts} where ${dealContacts.dealId} = ${deals.id}
      and ${dealContacts.contactId} = ${contactId})`;
    const theirs = await find(or(eq(deals.primaryContactId, contactId), involved));
    if (theirs.length > 0) return theirs.length === 1 ? theirs[0].id : null;
  }
  if (!organizationId) return null;
  const company = await find(eq(deals.organizationId, organizationId));
  return company.length === 1 ? company[0].id : null;
}

export type NewMessage = {
  providerMessageId: string;
  conversationId: string;
  internetMessageId: string | null;
  from: EmailAddress;
  to: EmailAddress[];
  cc: EmailAddress[];
  subject: string;
  snippet: string;
  bodyText: string | null;
  bodyHtml: string | null;
  hasAttachments: boolean;
  isRead: boolean;
  sentAt: Date;
  match: Match;
  /** An out-of-office and the like: kept, but it is not contact from a person. */
  isAutomatic?: boolean;
  /** True if sending it has put it on the timeline already. */
  isLogged?: boolean;
};

/** One timeline entry per message, even when two of us have a copy of it. */
const timelineId = (m: Pick<NewMessage, "internetMessageId" | "providerMessageId">) =>
  `mail:${m.internetMessageId ?? m.providerMessageId}`;

/**
 * Saves messages with their conversations and timeline entries, and moves the
 * "last contacted" dates. Returns the conversation of each new message, by the
 * message's provider id.
 */
export async function storeMessages(mailbox: Mailbox, messages: NewMessage[]): Promise<Map<string, string>> {
  const threadOf = new Map<string, string>();
  if (messages.length === 0) return threadOf;
  const workspaceId = mailbox.workspaceId;

  const dealFor = new Map<string, string | null>();
  for (const m of messages) {
    if (dealFor.has(m.conversationId)) continue;
    dealFor.set(m.conversationId, await onlyOpenDeal(workspaceId, m.match));
  }

  await db.transaction(async (tx) => {
    const kept = await holdPrivateList(mailbox.id, tx);
    for (const m of messages) {
      if (hasPrivate(kept, m)) continue;
      const threadId = await threadFor(tx, mailbox, m, dealFor.get(m.conversationId) ?? null);
      const [inserted] = await tx
        .insert(emailMessages)
        .values({
          workspaceId,
          mailboxId: mailbox.id,
          threadId,
          providerMessageId: m.providerMessageId,
          internetMessageId: m.internetMessageId,
          direction: m.match.direction,
          fromEmail: m.from.email,
          fromName: m.from.name ?? null,
          toRecipients: m.to,
          ccRecipients: m.cc,
          subject: m.subject,
          snippet: m.snippet.slice(0, 300),
          bodyText: m.bodyText,
          bodyHtml: m.bodyHtml,
          hasAttachments: m.hasAttachments,
          isRead: m.isRead || m.match.direction === "out",
          sentAt: m.sentAt,
        })
        .onConflictDoNothing()
        .returning({ id: emailMessages.id });
      if (!inserted) continue;
      threadOf.set(m.providerMessageId, threadId);
      if (!m.isLogged) await logMessage(tx, mailbox, m, threadId);
      if (!m.isAutomatic) await touchRecords(tx, workspaceId, m, threadId);
    }
    for (const threadId of new Set(threadOf.values())) await refreshThread(tx, threadId);
  });
  return threadOf;
}

/** The conversation a message belongs to, made if this is the first we have of it. */
async function threadFor(tx: Tx, mailbox: Mailbox, m: NewMessage, dealId: string | null): Promise<string> {
  const links = { contactId: m.match.contactId, organizationId: m.match.organizationId, dealId };
  const [created] = await tx
    .insert(emailThreads)
    .values({
      workspaceId: mailbox.workspaceId,
      mailboxId: mailbox.id,
      providerThreadId: m.conversationId,
      subject: m.subject,
      lastMessageAt: m.sentAt,
      lastDirection: m.match.direction,
      ...links,
    })
    .onConflictDoNothing()
    .returning({ id: emailThreads.id });
  if (created) return created.id;
  const [existing] = await tx
    .select()
    .from(emailThreads)
    .where(and(eq(emailThreads.mailboxId, mailbox.id), eq(emailThreads.providerThreadId, m.conversationId)));
  // Links are only filled in when there are none, so a choice somebody made by hand stays made.
  if (!existing.contactId && !existing.organizationId && !existing.dealId) {
    await tx.update(emailThreads).set(links).where(eq(emailThreads.id, existing.id));
  }
  return existing.id;
}

async function logMessage(tx: Tx, mailbox: Mailbox, m: NewMessage, threadId: string) {
  const { contactId, organizationId, direction } = m.match;
  const subjectId = contactId ?? organizationId;
  if (!subjectId) return;
  const subject = m.subject || "(no subject)";
  const isOwn = cleanAddress(m.from.email) === cleanAddress(mailbox.email);
  await tx
    .insert(activities)
    .values({
      workspaceId: mailbox.workspaceId,
      type: "email",
      source: "email_sync",
      subjectType: contactId ? "contact" : "organization",
      subjectId,
      subject: direction === "in" ? `Email from ${m.from.name || m.from.email}: ${subject}` : subject,
      body: m.snippet || null,
      metadata: { direction, threadId, from: m.from.email },
      occurredAt: m.sentAt,
      createdBy: isOwn ? mailbox.userId : null,
      externalId: timelineId(m),
    })
    .onConflictDoNothing();
}

/** Moves "last contacted", "last reply" and a deal's "last activity" forward, never back. */
async function touchRecords(tx: Tx, workspaceId: string, m: NewMessage, threadId: string) {
  const at = m.sentAt.toISOString();
  const later = (column: unknown) => sql`greatest(${column}, ${at}::timestamptz)`;
  const ids = [...m.match.contactIds].sort();
  const sender = cleanAddress(m.from.email);
  if (ids.length > 0) {
    await tx
      .update(contacts)
      .set({
        lastContactedAt: later(contacts.lastContactedAt),
        ...(m.match.direction === "in"
          ? { lastReplyAt: sql`case when lower(${contacts.email}) = ${sender} then ${later(contacts.lastReplyAt)} else ${contacts.lastReplyAt} end` }
          : {}),
      })
      .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, ids)));
  }
  if (m.match.organizationId) {
    await tx
      .update(organizations)
      .set({ lastContactedAt: later(organizations.lastContactedAt) })
      .where(and(eq(organizations.workspaceId, workspaceId), eq(organizations.id, m.match.organizationId)));
  }
  await tx
    .update(deals)
    .set({ lastActivityAt: later(deals.lastActivityAt) })
    .where(
      and(
        eq(deals.workspaceId, workspaceId),
        sql`${deals.id} = (select deal_id from email_threads where id = ${threadId})`,
      ),
    );
}

/**
 * Works out a conversation's summary from its messages, whatever order they
 * came in. An "out of office" does not count as the last word. New mail brings
 * an archived conversation back. A conversation with no messages left goes.
 */
export async function refreshThread(tx: Tx | typeof db, threadId: string): Promise<void> {
  const messages = sql`(select * from email_messages where thread_id = ${threadId})`;
  const [row] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${messages} m`);
  if (!row?.n) {
    await tx.delete(emailThreads).where(eq(emailThreads.id, threadId));
    return;
  }
  await tx.execute(sql`
    update email_threads t set
      message_count = ${row.n},
      subject = (select m.subject from ${messages} m order by m.sent_at, m.id limit 1),
      snippet = (select m.snippet from ${messages} m order by m.sent_at desc, m.id desc limit 1),
      last_message_at = (select max(m.sent_at) from ${messages} m),
      last_direction = (select m.direction from ${messages} m
        order by (m.subject ~* '^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office)'), m.sent_at desc, m.id desc limit 1),
      is_unread = exists (select 1 from ${messages} m where m.direction = 'in' and not m.is_read),
      archived_at = case when exists (select 1 from ${messages} m
        where m.direction = 'in' and m.created_at > t.archived_at and m.sent_at > t.archived_at - interval '1 day')
        then null else t.archived_at end,
      updated_at = now()
    where t.id = ${threadId}`);
}

/** Notes what Outlook says has been read. Never the other way: read here stays read here. */
export async function markReadFromOutlook(mailboxId: string, providerMessageIds: string[]): Promise<void> {
  if (providerMessageIds.length === 0) return;
  const changed = await db
    .update(emailMessages)
    .set({ isRead: true })
    .where(
      and(
        eq(emailMessages.mailboxId, mailboxId),
        inArray(emailMessages.providerMessageId, providerMessageIds),
        eq(emailMessages.isRead, false),
      ),
    )
    .returning({ threadId: emailMessages.threadId });
  for (const threadId of new Set(changed.map((r) => r.threadId))) await refreshThread(db, threadId);
}

/** Takes messages out of the CRM, with their timeline entries unless a colleague still has a copy. */
export async function removeMessages(mailboxId: string, providerMessageIds: string[]): Promise<number> {
  if (providerMessageIds.length === 0) return 0;
  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(emailMessages)
      .where(and(eq(emailMessages.mailboxId, mailboxId), inArray(emailMessages.providerMessageId, providerMessageIds)))
      .returning();
    await removeTimelineEntries(tx, gone);
    for (const threadId of new Set(gone.map((r) => r.threadId))) await refreshThread(tx, threadId);
    return gone.length;
  });
}

export async function removeTimelineEntries(
  tx: Tx,
  gone: Pick<typeof emailMessages.$inferSelect, "workspaceId" | "internetMessageId" | "providerMessageId">[],
) {
  if (gone.length === 0) return;
  await tx.delete(activities).where(
    and(
      eq(activities.workspaceId, gone[0].workspaceId),
      inArray(activities.externalId, gone.map(timelineId)),
      sql`not exists (select 1 from ${emailMessages} m where m.workspace_id = ${activities.workspaceId}
        and ${activities.externalId} = 'mail:' || m.internet_message_id)`,
    ),
  );
}

/**
 * Gives a new contact the conversations we already had with their address,
 * which until now belonged only to their company.
 */
export async function attachContact(workspaceId: string, contactId: string): Promise<void> {
  const [contact] = await db
    .select({ email: contacts.email, organizationId: contacts.organizationId })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)));
  if (!contact?.email) return;
  const email = cleanAddress(contact.email);
  const theirs = withAddress(email);
  await db.transaction(async (tx) => {
    await tx
      .update(emailThreads)
      .set({ contactId, organizationId: sql`coalesce(${emailThreads.organizationId}, ${contact.organizationId})` })
      .where(
        and(
          eq(emailThreads.workspaceId, workspaceId),
          isNull(emailThreads.contactId),
          sql`exists (select 1 from ${emailMessages} where ${emailMessages.threadId} = ${emailThreads.id} and ${theirs})`,
        ),
      );
    await tx
      .update(activities)
      .set({ subjectType: "contact", subjectId: contactId })
      .where(
        and(
          eq(activities.workspaceId, workspaceId),
          eq(activities.source, "email_sync"),
          eq(activities.subjectType, "organization"),
          sql`exists (select 1 from ${emailMessages} where ${emailMessages.workspaceId} = ${workspaceId}
            and ${activities.externalId} = 'mail:' || ${emailMessages.internetMessageId} and ${theirs})`,
        ),
      );
    const [last] = await tx
      .select({
        contacted: sql<string | null>`max(${emailMessages.sentAt})`,
        replied: sql<string | null>`max(${emailMessages.sentAt}) filter (where ${emailMessages.fromEmail} = ${email})`,
      })
      .from(emailMessages)
      .where(and(eq(emailMessages.workspaceId, workspaceId), theirs));
    await tx
      .update(contacts)
      .set({
        lastContactedAt: sql`greatest(${contacts.lastContactedAt}, ${last?.contacted ?? null}::timestamptz)`,
        lastReplyAt: sql`greatest(${contacts.lastReplyAt}, ${last?.replied ?? null}::timestamptz)`,
      })
      .where(eq(contacts.id, contactId));
  });
}

/** SQL for "this message is from, to or copied to that address". Addresses are stored in lower case. */
export const withAddress = (email: string) => {
  const inList = JSON.stringify([{ email }]);
  return sql`(${emailMessages.fromEmail} = ${email} or ${emailMessages.toRecipients} @> ${inList}::jsonb
    or ${emailMessages.ccRecipients} @> ${inList}::jsonb)`;
};

/**
 * The email we sent that a message answers: one named in its headers, or else
 * our last one in the same conversation, or else our last one to that person
 * with the same subject, for mail apps that leave the headers out.
 */
export async function sendAnsweredBy(answer: {
  workspaceId: string;
  replyIds: string[];
  threadId: string | null;
  person: string | null;
  subject: string;
  at: Date;
}): Promise<typeof emailSends.$inferSelect | null> {
  const newest = (where: SQL | undefined, limit = 1) =>
    db
      .select()
      .from(emailSends)
      .where(
        and(
          eq(emailSends.workspaceId, answer.workspaceId),
          sql`${emailSends.sentAt} <= ${answer.at.toISOString()}::timestamptz + interval '1 minute'`,
          where,
        ),
      )
      .orderBy(desc(emailSends.sentAt))
      .limit(limit);

  if (answer.replyIds.length > 0) {
    const [named] = await newest(inArray(emailSends.internetMessageId, answer.replyIds));
    if (named) return named;
  }
  if (answer.threadId) {
    const [last] = await newest(eq(emailSends.threadId, answer.threadId));
    if (last) return last;
  }
  const subject = baseSubject(answer.subject);
  if (!answer.person || !subject) return null;
  const recent = await newest(
    and(eq(emailSends.toEmail, cleanAddress(answer.person)), sql`${emailSends.sentAt} > now() - interval '60 days'`),
    50,
  );
  return recent.find((s) => baseSubject(s.subject) === subject) ?? null;
}
