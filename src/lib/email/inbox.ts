import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { contactName } from "@/lib/crm/names";
import type { SubjectRef } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import {
  contacts,
  deals,
  emailEvents,
  emailMessages,
  emailSends,
  emailThreads,
  inboxItems,
  mailboxes,
  organizations,
  suggestedContacts,
} from "@/lib/db/schema";

import { cleanAddress } from "./addresses";
import type { InboxFilters } from "./filters";
import { suggestedTo } from "./people";
import { mailSays, withAddress } from "./threads";

// Reading conversations, for the inbox and for the pages of contacts,
// companies and deals.

export const PAGE_SIZE = 40;

const contains = (column: PgColumn | SQL, query: string) =>
  sql`${column} ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`;

/**
 * Two of us on one email have a copy each. Where everybody's mail is shown,
 * only the fuller copy of a conversation is.
 */
const notACopy = sql`not exists (
  select 1 from email_messages mine
  join email_messages other on other.internet_message_id = mine.internet_message_id
    and other.workspace_id = mine.workspace_id and other.thread_id <> mine.thread_id
  join email_threads t2 on t2.id = other.thread_id
  where mine.thread_id = ${emailThreads.id} and mine.sent_at = ${emailThreads.lastMessageAt}
    and (t2.message_count, t2.id) > (${emailThreads.messageCount}, ${emailThreads.id}))`;

/** The conversations with a message like this. Found from the messages, which have an index for it. */
const withMessage = (workspaceId: string, like: SQL) =>
  sql`${emailThreads.id} in (select ${emailMessages.threadId} from ${emailMessages}
    where ${emailMessages.workspaceId} = ${workspaceId} and ${like})`;

function matching(workspaceId: string, userId: string, { who, show, q }: InboxFilters): SQL | undefined {
  return and(
    eq(emailThreads.workspaceId, workspaceId),
    who === "mine" ? eq(mailboxes.userId, userId) : notACopy,
    show === "archived" ? isNotNull(emailThreads.archivedAt) : isNull(emailThreads.archivedAt),
    show === "unread" ? eq(emailThreads.isUnread, true) : undefined,
    show === "ours" ? eq(emailThreads.lastDirection, "in") : undefined,
    show === "theirs" ? eq(emailThreads.lastDirection, "out") : undefined,
    q
      ? or(
          contains(emailThreads.subject, q),
          contains(sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}, ${contacts.email})`, q),
          contains(organizations.name, q),
          contains(deals.name, q),
          // One or two letters are in nearly every message, so those are only looked for above.
          q.length > 2 ? withMessage(workspaceId, mailSays(q)) : undefined,
        )
      : undefined,
  );
}

const ROW = {
  id: emailThreads.id,
  subject: emailThreads.subject,
  snippet: emailThreads.snippet,
  messageCount: emailThreads.messageCount,
  lastMessageAt: emailThreads.lastMessageAt,
  lastDirection: emailThreads.lastDirection,
  isUnread: emailThreads.isUnread,
  archivedAt: emailThreads.archivedAt,
  contactId: emailThreads.contactId,
  firstName: contacts.firstName,
  lastName: contacts.lastName,
  contactEmail: contacts.email,
  organizationId: emailThreads.organizationId,
  organizationName: organizations.name,
  dealId: emailThreads.dealId,
  dealName: deals.name,
  mailboxUserId: mailboxes.userId,
  /** Whoever wrote to us last, or the first person we wrote to, for a conversation with no contact. */
  otherPerson: sql<string | null>`coalesce(
    (select coalesce(m.from_name, m.from_email) from email_messages m
      where m.thread_id = ${emailThreads.id} and m.direction = 'in' order by m.sent_at desc limit 1),
    (select coalesce(nullif(m.to_recipients -> 0 ->> 'name', ''), m.to_recipients -> 0 ->> 'email') from email_messages m
      where m.thread_id = ${emailThreads.id} order by m.sent_at desc limit 1))`,
};

const withJoins = () =>
  db
    .select(ROW)
    .from(emailThreads)
    .innerJoin(mailboxes, eq(mailboxes.id, emailThreads.mailboxId))
    .leftJoin(contacts, eq(contacts.id, emailThreads.contactId))
    .leftJoin(organizations, eq(organizations.id, emailThreads.organizationId))
    .leftJoin(deals, eq(deals.id, emailThreads.dealId));

type Row = Awaited<ReturnType<typeof withJoins>>[number];
export type ThreadRow = ReturnType<typeof toThreadRow>;

const toThreadRow = ({ firstName, lastName, ...row }: Row) => ({
  ...row,
  who: row.contactId ? contactName({ firstName, lastName, email: row.contactEmail }) : (row.otherPerson ?? "Unknown"),
});

/** One page of the inbox, newest first. */
export async function listThreads(workspaceId: string, userId: string, filters: InboxFilters) {
  const where = matching(workspaceId, userId, filters);
  const [rows, [total]] = await Promise.all([
    withJoins()
      .where(where)
      .orderBy(desc(emailThreads.lastMessageAt), desc(emailThreads.id))
      .limit(PAGE_SIZE)
      .offset((filters.page - 1) * PAGE_SIZE),
    db
      .select({ n: count() })
      .from(emailThreads)
      .innerJoin(mailboxes, eq(mailboxes.id, emailThreads.mailboxId))
      .leftJoin(contacts, eq(contacts.id, emailThreads.contactId))
      .leftJoin(organizations, eq(organizations.id, emailThreads.organizationId))
      .leftJoin(deals, eq(deals.id, emailThreads.dealId))
      .where(where),
  ]);
  return { threads: rows.map(toThreadRow), total: total.n };
}

/** The conversations either side of one in the list it was opened from. */
export async function neighbours(
  workspaceId: string,
  userId: string,
  filters: InboxFilters,
  thread: { id: string; lastMessageAt: Date },
): Promise<{ newer: string | null; older: string | null }> {
  const here = sql`(${thread.lastMessageAt.toISOString()}::timestamptz, ${thread.id}::uuid)`;
  const position = sql`(date_trunc('milliseconds', ${emailThreads.lastMessageAt}), ${emailThreads.id})`;
  const find = async (side: "newer" | "older") => {
    const order = side === "newer" ? asc : desc;
    const [row] = await withJoins()
      .where(
        and(
          matching(workspaceId, userId, filters),
          side === "newer" ? sql`${position} > ${here}` : sql`${position} < ${here}`,
        ),
      )
      .orderBy(order(emailThreads.lastMessageAt), order(emailThreads.id))
      .limit(1);
    return row?.id ?? null;
  };
  const [newer, older] = await Promise.all([find("newer"), find("older")]);
  return { newer, older };
}

/** A conversation and its messages, oldest first. Null if it is not in this workspace. */
export async function getThread(workspaceId: string, threadId: string) {
  const [row] = await withJoins().where(and(eq(emailThreads.id, threadId), eq(emailThreads.workspaceId, workspaceId)));
  if (!row) return null;
  const messages = await db
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.threadId, threadId), eq(emailMessages.workspaceId, workspaceId)))
    .orderBy(asc(emailMessages.sentAt), asc(emailMessages.id));
  const sends = await sendsIn(workspaceId, [threadId]);
  return { ...toThreadRow(row), messages, sends };
}

/** The conversations of a contact, a company with everyone at it, or a deal. */
export async function threadsOf(workspaceId: string, { type, id }: SubjectRef, limit: number) {
  const about = await aboutSubject(workspaceId, { type, id });
  if (!about) return { threads: [], total: 0 };
  const where = and(eq(emailThreads.workspaceId, workspaceId), about, notACopy);
  const [rows, [total]] = await Promise.all([
    withJoins().where(where).orderBy(desc(emailThreads.lastMessageAt), desc(emailThreads.id)).limit(limit),
    db.select({ n: count() }).from(emailThreads).where(where),
  ]);
  return { threads: rows.map(toThreadRow), total: total.n };
}

async function aboutSubject(workspaceId: string, { type, id }: SubjectRef): Promise<SQL | undefined> {
  if (type === "deal") return eq(emailThreads.dealId, id);
  if (type === "organization") {
    return or(
      eq(emailThreads.organizationId, id),
      sql`${emailThreads.contactId} in (select ${contacts.id} from ${contacts}
        where ${contacts.workspaceId} = ${workspaceId} and ${contacts.organizationId} = ${id})`,
    );
  }
  if (type !== "contact") return undefined;
  const [contact] = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)));
  // Also the conversations they were only copied into.
  const onIt = contact?.email ? withMessage(workspaceId, withAddress(cleanAddress(contact.email))) : undefined;
  return or(eq(emailThreads.contactId, id), onIt);
}

export type SendSummary = Pick<
  typeof emailSends.$inferSelect,
  | "id" | "threadId" | "internetMessageId" | "toEmail" | "subject" | "status" | "kind" | "sentAt" | "trackOpens"
  | "trackClicks" | "openCount" | "lastOpenedAt" | "clickCount" | "repliedAt" | "bouncedAt" | "failureReason" | "sentBy"
> & { links: { url: string; count: number; last: Date }[] };

const SEND = {
  id: emailSends.id,
  threadId: emailSends.threadId,
  internetMessageId: emailSends.internetMessageId,
  toEmail: emailSends.toEmail,
  subject: emailSends.subject,
  status: emailSends.status,
  kind: emailSends.kind,
  sentAt: emailSends.sentAt,
  trackOpens: emailSends.trackOpens,
  trackClicks: emailSends.trackClicks,
  openCount: emailSends.openCount,
  lastOpenedAt: emailSends.lastOpenedAt,
  clickCount: emailSends.clickCount,
  repliedAt: emailSends.repliedAt,
  bouncedAt: emailSends.bouncedAt,
  failureReason: emailSends.failureReason,
  sentBy: emailSends.sentBy,
};

/** The emails the CRM sent in these conversations, and what became of them. */
export function sendsIn(workspaceId: string, threadIds: string[]): Promise<SendSummary[]> {
  return threadIds.length === 0 ? Promise.resolve([]) : findSends(workspaceId, inArray(emailSends.threadId, threadIds), 500);
}

/** Emails that are in no conversation: campaigns, those that failed, and those whose mail has been deleted. */
export async function looseSends(workspaceId: string, { type, id }: SubjectRef, limit: number): Promise<SendSummary[]> {
  if (type !== "contact" && type !== "organization") return [];
  const about =
    type === "contact"
      ? eq(emailSends.contactId, id)
      : sql`${emailSends.contactId} in (select ${contacts.id} from ${contacts}
          where ${contacts.workspaceId} = ${workspaceId} and ${contacts.organizationId} = ${id})`;
  return findSends(workspaceId, and(isNull(emailSends.threadId), sql`${emailSends.status} <> 'queued'`, about), limit);
}

async function findSends(workspaceId: string, where: SQL | undefined, limit: number): Promise<SendSummary[]> {
  const sends = await db
    .select(SEND)
    .from(emailSends)
    .where(and(eq(emailSends.workspaceId, workspaceId), where))
    .orderBy(sql`${emailSends.sentAt} desc nulls last`)
    .limit(limit);
  const clicked = sends.filter((s) => s.clickCount > 0).map((s) => s.id);
  const links =
    clicked.length === 0
      ? []
      : await db
          .select({
            sendId: emailEvents.sendId,
            url: sql<string>`${emailEvents.url}`,
            count: count(),
            last: sql<string>`max(${emailEvents.occurredAt})`,
          })
          .from(emailEvents)
          .where(
            and(
              eq(emailEvents.workspaceId, workspaceId),
              inArray(emailEvents.sendId, clicked),
              eq(emailEvents.type, "click"),
              // Security scanners follow every link. Only people count.
              eq(emailEvents.isMachine, false),
              isNotNull(emailEvents.url),
            ),
          )
          .groupBy(emailEvents.sendId, emailEvents.url)
          .orderBy(desc(count()));
  return sends.map((s) => ({
    ...s,
    links: links.filter((l) => l.sendId === s.id).map(({ url, count: n, last }) => ({ url, count: n, last: new Date(last) })),
  }));
}

/** What is waiting on each tab. Unread and suggested people count only the person's own mailbox: nobody else's is theirs to clear. */
export async function inboxCounts(workspaceId: string, userId: string) {
  const [[email], [people], [triage]] = await Promise.all([
    db
      .select({ n: count() })
      .from(emailThreads)
      .innerJoin(mailboxes, eq(mailboxes.id, emailThreads.mailboxId))
      .where(
        and(
          eq(emailThreads.workspaceId, workspaceId),
          eq(mailboxes.userId, userId),
          eq(emailThreads.isUnread, true),
          isNull(emailThreads.archivedAt),
        ),
      ),
    db
      .select({ n: count() })
      .from(suggestedContacts)
      .where(and(suggestedTo({ workspaceId, userId }), eq(suggestedContacts.status, "pending"))),
    db
      .select({ n: count() })
      .from(inboxItems)
      .where(and(eq(inboxItems.workspaceId, workspaceId), eq(inboxItems.status, "pending"))),
  ]);
  return { email: email.n, people: people.n, triage: triage.n };
}

/** One message, if it is in this workspace. */
export async function getMessage(workspaceId: string, messageId: string) {
  const [message] = await db
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.id, messageId), eq(emailMessages.workspaceId, workspaceId)));
  return message ?? null;
}
