import "server-only";
import { and, count, desc, eq, inArray, max, or, sql } from "drizzle-orm";

import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { activities, auditLog, contacts, contracts, dealContacts, deals, organizations, projects, quotes, tasks } from "@/lib/db/schema";

export type DealPerson = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  role: string | null;
  main: boolean;
};

/** One deal with everything its page shows, or null. */
export async function getDeal(workspaceId: string, id: string) {
  const [row] = await db
    .select({ deal: deals, organizationName: organizations.name })
    .from(deals)
    .leftJoin(organizations, eq(organizations.id, deals.organizationId))
    .where(and(eq(deals.id, id), eq(deals.workspaceId, workspaceId)));
  return row ? { ...row.deal, organizationName: row.organizationName } : null;
}

export type DealDetail = NonNullable<Awaited<ReturnType<typeof getDeal>>>;

/** Everybody on a deal: the main contact first, whether or not they have a role. */
export async function getDealPeople(
  workspaceId: string,
  deal: Pick<DealDetail, "id" | "primaryContactId">,
): Promise<DealPerson[]> {
  const links = await db
    .select({ contactId: dealContacts.contactId, role: dealContacts.role })
    .from(dealContacts)
    .where(and(eq(dealContacts.workspaceId, workspaceId), eq(dealContacts.dealId, deal.id)));
  const roles = new Map(links.map((l) => [l.contactId, l.role]));
  const ids = [...new Set([deal.primaryContactId, ...roles.keys()].filter((c): c is string => Boolean(c)))];
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      title: contacts.title,
    })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, ids)));
  return rows
    .map((c) => ({
      id: c.id,
      name: contactName(c),
      title: c.title,
      email: c.email,
      role: roles.get(c.id) ?? null,
      main: c.id === deal.primaryContactId,
    }))
    .sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name));
}

/** The quotes, projects and contracts that hang off a deal, and what deleting it would take away. */
export async function getDealLinks(workspaceId: string, id: string) {
  const [dealQuotes, dealProjects, dealContracts, renewed, [entries], [jobs]] = await Promise.all([
    db
      .select({
        id: quotes.id,
        quoteNumber: quotes.quoteNumber,
        status: quotes.status,
        subtotalPence: quotes.subtotalPence,
        totalPence: quotes.totalPence,
        currency: quotes.currency,
        validUntil: quotes.validUntil,
        sentAt: quotes.sentAt,
        viewedAt: quotes.viewedAt,
        revisionOfId: quotes.revisionOfId,
      })
      .from(quotes)
      .where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.dealId, id)))
      .orderBy(desc(quotes.createdAt)),
    db
      .select({ id: projects.id, name: projects.name, status: projects.status })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.dealId, id))),
    db
      .select({
        id: contracts.id,
        name: contracts.name,
        status: contracts.status,
        endDate: contracts.endDate,
        dealId: contracts.dealId,
      })
      .from(contracts)
      .where(
        and(eq(contracts.workspaceId, workspaceId), or(eq(contracts.dealId, id), eq(contracts.renewalDealId, id))),
      ),
    // Renewing a contract frees it for its next renewal deal, so which deal it was is in the history.
    db
      .selectDistinct({ id: contracts.id, name: contracts.name, endDate: contracts.endDate })
      .from(auditLog)
      .innerJoin(contracts, and(eq(contracts.id, auditLog.entityId), eq(contracts.workspaceId, workspaceId)))
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "contract.renewed"),
          sql`${auditLog.before}->>'renewalDealId' = ${id}`,
        ),
      ),
    db
      .select({ n: count(), last: max(activities.occurredAt) })
      .from(activities)
      .where(
        and(eq(activities.workspaceId, workspaceId), eq(activities.subjectType, "deal"), eq(activities.subjectId, id)),
      ),
    db
      .select({ n: count() })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.subjectType, "deal"), eq(tasks.subjectId, id))),
  ]);
  return {
    quotes: dealQuotes,
    projects: dealProjects,
    /** Came from this deal. */
    contracts: dealContracts.filter((c) => c.dealId === id),
    /** This deal is to renew them. */
    renewing: dealContracts.filter((c) => c.dealId !== id),
    /** They have been renewed since. */
    renewed: renewed.filter((r) => !dealContracts.some((c) => c.id === r.id)),
    activityCount: entries.n,
    lastActivityAt: entries.last,
    taskCount: jobs.n,
  };
}
