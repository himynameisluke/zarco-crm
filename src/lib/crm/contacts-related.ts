import "server-only";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  contacts,
  contracts,
  dealContacts,
  deals,
  emailSends,
  emailThreads,
  invoices,
  licenceAccounts,
  organizations,
  projects,
  quotes,
  tasks,
} from "@/lib/db/schema";

import type { SubjectRef } from "./subjects";

// What is linked to a contact or a company, for their pages.

/** Longer lists are cut here, and the page says so. */
export const RELATED_LIMIT = 50;

type Of = { contactId: string } | { organizationId: string };

/** Open deals first, then the most recently changed. For a contact, any deal they have a part in. */
export async function getDeals(workspaceId: string, of: Of) {
  const theirs =
    "contactId" in of
      ? sql`(${deals.primaryContactId} = ${of.contactId} or ${deals.id} in (
          select ${dealContacts.dealId} from ${dealContacts} where ${dealContacts.contactId} = ${of.contactId}))`
      : eq(deals.organizationId, of.organizationId);
  return db
    .select({
      id: deals.id,
      name: deals.name,
      stage: deals.stage,
      valuePence: deals.valuePence,
      currency: deals.currency,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(deals)
    .where(and(eq(deals.workspaceId, workspaceId), theirs))
    .orderBy(sql`${deals.stage} in ('won', 'lost')`, desc(deals.updatedAt))
    .limit(RELATED_LIMIT);
}

export async function getQuotes(workspaceId: string, of: Of) {
  return db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      status: quotes.status,
      totalPence: quotes.totalPence,
      currency: quotes.currency,
      createdAt: quotes.createdAt,
      dealName: deals.name,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(quotes)
    .innerJoin(deals, eq(deals.id, quotes.dealId))
    .where(
      and(
        eq(quotes.workspaceId, workspaceId),
        "contactId" in of ? eq(quotes.contactId, of.contactId) : eq(quotes.organizationId, of.organizationId),
      ),
    )
    .orderBy(desc(quotes.createdAt))
    .limit(RELATED_LIMIT);
}

export async function getContracts(workspaceId: string, organizationId: string) {
  return db
    .select({
      id: contracts.id,
      name: contracts.name,
      status: contracts.status,
      valuePence: contracts.valuePence,
      currency: contracts.currency,
      billingPeriod: contracts.billingPeriod,
      endDate: contracts.endDate,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(contracts)
    .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.organizationId, organizationId)))
    .orderBy(sql`${contracts.status} <> 'active'`, asc(contracts.endDate))
    .limit(RELATED_LIMIT);
}

export async function getProjects(workspaceId: string, organizationId: string) {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      health: projects.health,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.organizationId, organizationId)))
    .orderBy(sql`${projects.status} in ('completed', 'cancelled')`, desc(projects.updatedAt))
    .limit(RELATED_LIMIT);
}

/** People at a company, most recently spoken to first. */
export async function getPeople(workspaceId: string, organizationId: string) {
  return db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      title: contacts.title,
      email: contacts.email,
      phone: contacts.phone,
      stage: contacts.lifecycleStage,
      lastContactedAt: contacts.lastContactedAt,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.organizationId, organizationId)))
    .orderBy(sql`${contacts.lastContactedAt} desc nulls last`, asc(contacts.firstName), asc(contacts.id))
    .limit(RELATED_LIMIT);
}

export async function getSubsidiaries(workspaceId: string, organizationId: string) {
  return db
    .select({ id: organizations.id, name: organizations.name, total: sql<number>`count(*) over ()::int` })
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), eq(organizations.parentId, organizationId)))
    .orderBy(asc(organizations.name))
    .limit(10);
}

/** How much there is under each tab of a company's page, so that empty ones can be left out. */
export async function getCompanyCounts(workspaceId: string, organizationId: string) {
  const count = (table: typeof projects | typeof deals | typeof quotes | typeof contracts | typeof licenceAccounts | typeof invoices) =>
    db.$count(table, and(eq(table.workspaceId, workspaceId), eq(table.organizationId, organizationId)));
  const colleagues = db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.organizationId, organizationId)));
  const [projectCount, dealCount, quoteCount, contractCount, licences, bills, threads, sends] = await Promise.all([
    count(projects),
    count(deals),
    count(quotes),
    count(contracts),
    count(licenceAccounts),
    count(invoices),
    db.$count(emailThreads, and(eq(emailThreads.workspaceId, workspaceId), sql`(${emailThreads.organizationId} = ${organizationId} or ${emailThreads.contactId} in ${colleagues})`)),
    db.$count(emailSends, and(eq(emailSends.workspaceId, workspaceId), inArray(emailSends.contactId, colleagues))),
  ]);
  return {
    projects: projectCount,
    deals: dealCount,
    quotes: quoteCount,
    money: contractCount + licences + bills,
    emails: threads + sends,
  };
}

/** Open tasks about a record, the soonest due first. */
export async function getOpenTasks(workspaceId: string, subject: SubjectRef) {
  return db
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      dueAt: tasks.dueAt,
      assignedTo: tasks.assignedTo,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.workspaceId, workspaceId),
        eq(tasks.subjectType, subject.type),
        eq(tasks.subjectId, subject.id),
        notInArray(tasks.status, ["done", "cancelled"]),
      ),
    )
    .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.createdAt))
    .limit(RELATED_LIMIT);
}
