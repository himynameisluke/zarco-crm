import "server-only";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import { contactName } from "@/lib/crm/names";
import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import {
  contacts,
  deals,
  emailEvents,
  emailSends,
  emailThreads,
  integrations,
  invoices,
  mailboxes,
  organizations,
  quotes,
  workspaceInvites,
  workspaceMembers,
} from "@/lib/db/schema";
import { addUp } from "@/lib/deals/totals";
import { getWorkspaceSettings, hasCompanyDetails } from "@/lib/workspace/settings";

import { combineEngagement, type Engagement } from "./engagement";

// What Home shows that is not a deal or a task. `userId` narrows each one to
// that person's own; leave it out for everyone's.

/** Conversations where the customer spoke last, with the newest first. */
export async function getRepliesWaiting(workspaceId: string, userId: string | undefined, limit: number) {
  const where = and(
    eq(emailThreads.workspaceId, workspaceId),
    eq(emailThreads.lastDirection, "in"),
    isNull(emailThreads.archivedAt),
    userId
      ? inArray(emailThreads.mailboxId, db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.userId, userId)))
      : undefined,
  );
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: emailThreads.id,
        subject: emailThreads.subject,
        snippet: emailThreads.snippet,
        lastMessageAt: emailThreads.lastMessageAt,
        isUnread: emailThreads.isUnread,
        contactId: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        companyName: organizations.name,
      })
      .from(emailThreads)
      .leftJoin(contacts, eq(contacts.id, emailThreads.contactId))
      .leftJoin(organizations, eq(organizations.id, emailThreads.organizationId))
      .where(where)
      .orderBy(desc(emailThreads.lastMessageAt))
      .limit(limit),
    db.select({ total: count() }).from(emailThreads).where(where),
  ]);
  return {
    total,
    threads: rows.map((t) => ({ ...t, who: t.contactId ? contactName(t) : (t.companyName ?? "Someone new") })),
  };
}

/**
 * What customers owe on invoices that are past their due date. Goes by the
 * date as well as the status, which is only as fresh as the last sync.
 */
export async function getOverdueInvoices(workspaceId: string) {
  const rows = await db
    .select({ currency: invoices.currency, total: invoices.totalPence, paid: invoices.paidPence })
    .from(invoices)
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        or(
          eq(invoices.status, "overdue"),
          and(inArray(invoices.status, ["issued", "partially_paid"]), lt(invoices.dueDate, businessDateString())),
        ),
      ),
    );
  const owed = rows.map((r) => ({ currency: r.currency, pence: Math.max(0, r.total - r.paid) }));
  return { count: rows.length, owed: addUp(owed) };
}

/** People who opened or clicked an email, or looked at a quote, in the last fortnight. */
export async function getEngagement(workspaceId: string, userId: string | undefined, limit: number): Promise<Engagement[]> {
  const since = new Date(Date.now() - 14 * 86_400_000);
  const [events, viewed] = await Promise.all([
    db
      .select({
        type: emailEvents.type,
        at: emailEvents.occurredAt,
        subject: emailSends.subject,
        contactId: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
      })
      .from(emailEvents)
      .innerJoin(emailSends, eq(emailSends.id, emailEvents.sendId))
      .innerJoin(contacts, eq(contacts.id, emailSends.contactId))
      .where(
        and(
          eq(emailEvents.workspaceId, workspaceId),
          gte(emailEvents.occurredAt, since),
          inArray(emailEvents.type, ["open", "click"]),
          // Mail scanners open everything. They are not interested.
          eq(emailEvents.isMachine, false),
          userId ? eq(emailSends.sentBy, userId) : undefined,
        ),
      )
      .orderBy(desc(emailEvents.occurredAt))
      .limit(200),
    db
      .select({
        id: quotes.id,
        quoteNumber: quotes.quoteNumber,
        at: quotes.viewedAt,
        recipientName: quotes.recipientName,
        companyName: organizations.name,
      })
      .from(quotes)
      .innerJoin(deals, eq(deals.id, quotes.dealId))
      .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
      .where(
        and(
          eq(quotes.workspaceId, workspaceId),
          isNotNull(quotes.viewedAt),
          gte(quotes.viewedAt, since),
          userId ? or(eq(deals.ownerId, userId), eq(quotes.createdBy, userId)) : undefined,
        ),
      )
      .orderBy(desc(quotes.viewedAt))
      .limit(50),
  ]);
  return combineEngagement(
    [
      ...events.map((e) => ({
        who: contactName(e),
        did: e.type === "click" ? ("clicked" as const) : ("opened" as const),
        what: e.subject,
        href: `/contacts/${e.contactId}`,
        at: e.at,
      })),
      ...viewed.flatMap((q) =>
        q.at
          ? [{ who: q.recipientName ?? q.companyName, did: "opened_quote" as const, what: q.quoteNumber, href: `/quotes/${q.id}`, at: q.at }]
          : [],
      ),
    ],
    limit,
  );
}

export type SetupStep = { key: string; label: string; detail: string; href: string; done: boolean; adminOnly?: boolean };

/** The first things to do in a new workspace, and which of them are done. */
export async function getSetupSteps(workspaceId: string, userId: string): Promise<SetupStep[]> {
  const has = (query: Promise<unknown[]>) => query.then((rows) => rows.length > 0);
  const [settings, mailbox, company, colleague, invite, licensing] = await Promise.all([
    getWorkspaceSettings(workspaceId),
    has(
      db
        .select({ id: mailboxes.id })
        .from(mailboxes)
        .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, userId)))
        .limit(1),
    ),
    has(db.select({ id: organizations.id }).from(organizations).where(eq(organizations.workspaceId, workspaceId)).limit(1)),
    has(
      db
        .select({ id: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), sql`${workspaceMembers.userId} <> ${userId}`))
        .limit(1),
    ),
    has(db.select({ id: workspaceInvites.id }).from(workspaceInvites).where(eq(workspaceInvites.workspaceId, workspaceId)).limit(1)),
    has(
      db
        .select({ id: integrations.id })
        .from(integrations)
        .where(
          and(
            eq(integrations.workspaceId, workspaceId),
            eq(integrations.provider, "licensing"),
            eq(integrations.status, "connected"),
          ),
        )
        .limit(1),
    ),
  ]);
  return [
    {
      key: "details",
      label: "Add your company details",
      detail: "Your registered name and address go on every quote and marketing email.",
      href: "/settings/workspace",
      done: hasCompanyDetails(settings),
      adminOnly: true,
    },
    {
      key: "mailbox",
      label: "Connect your mailbox",
      detail: "Emails with customers then show on their records, and you can send from here.",
      href: "/settings/integrations",
      done: mailbox,
    },
    {
      key: "company",
      label: "Add a company",
      detail: "Its people, deals and quotes all hang off it.",
      href: "/organizations/new",
      done: company,
    },
    {
      key: "colleagues",
      label: "Invite your colleagues",
      detail: "You can then give each other deals and tasks.",
      href: "/settings/team",
      done: colleague || invite,
      adminOnly: true,
    },
    {
      key: "licensing",
      label: "Connect the licensing portal",
      detail: "Brings in who has a licence, what they use and what they owe.",
      href: "/settings/integrations",
      done: licensing,
      adminOnly: true,
    },
  ];
}
