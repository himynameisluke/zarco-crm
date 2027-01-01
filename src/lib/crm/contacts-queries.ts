import "server-only";
import { cache } from "react";
import { and, eq, getTableColumns, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { authUsers, contacts, organizations } from "@/lib/db/schema";

import { MAX_SELECTION, type ListState, type Viewer } from "./views";
import {
  alphabetical,
  contactedFilter,
  ordered,
  ownerFilter,
  searchFilter,
  tagFilter,
  valueFilter,
  vocabularyOrder,
} from "./views-sql";
import { LIFECYCLE_STAGES } from "./vocabulary";

// What the contacts list, its export, "select all" and the contact page read.

export const CONTACTS_PER_PAGE = 50;

const nameSql = sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`;

/** Open deals per contact, as its main contact or one of the others. One row each, so joining it repeats nothing. */
const openDealsBy = (workspaceId: string) =>
  db
    .select({
      contactId: sql<string>`x.contact_id`.as("contact_id"),
      openDeals: sql<number>`count(distinct x.deal_id)::int`.as("open_deals"),
    })
    .from(
      sql`(
        select d.primary_contact_id as contact_id, d.id as deal_id from deals d
        where d.workspace_id = ${workspaceId} and d.stage not in ('won', 'lost') and d.primary_contact_id is not null
        union all
        select dc.contact_id, d.id from deal_contacts dc join deals d on d.id = dc.deal_id
        where d.workspace_id = ${workspaceId} and d.stage not in ('won', 'lost')
      ) x`,
    )
    .groupBy(sql`x.contact_id`)
    .as("open_deals_by_contact");

type OpenDeals = ReturnType<typeof openDealsBy>;

function whereFor(viewer: Viewer, { filters: f }: ListState, open: OpenDeals): SQL | undefined {
  return and(
    eq(contacts.workspaceId, viewer.id),
    searchFilter(
      f.q,
      [nameSql, contacts.email, contacts.phone, contacts.title, organizations.name, organizations.domain],
      contacts.phone,
    ),
    valueFilter(contacts.lifecycleStage, f.stage),
    ownerFilter(contacts.ownerId, f.owner, viewer.userId),
    tagFilter(contacts.tags, f.tag),
    valueFilter(contacts.leadSource, f.source),
    valueFilter(contacts.organizationId, f.company),
    contactedFilter(contacts.lastContactedAt, f.contacted),
    f.deal === "yes" ? sql`${open.openDeals} > 0` : f.deal === "no" ? sql`${open.openDeals} is null` : undefined,
  );
}

function orderFor({ sort, dir }: ListState, open: OpenDeals): SQL[] {
  const column: Record<string, SQL> = {
    // As it is shown: somebody with no name is listed under their address.
    name: alphabetical(sql`coalesce(nullif(${nameSql}, ''), ${contacts.email})`),
    company: alphabetical(organizations.name),
    email: alphabetical(contacts.email),
    stage: vocabularyOrder(contacts.lifecycleStage, LIFECYCLE_STAGES.map((s) => s.value)),
    deals: sql`${open.openDeals}`,
    owner: alphabetical(authUsers.email),
    score: sql`${contacts.score}`,
    contacted: sql`${contacts.lastContactedAt}`,
    updated: sql`${contacts.updatedAt}`,
  };
  // The id settles ties, so nobody is on two pages or on none.
  return [ordered(column[sort] ?? column.updated, dir), sql`${contacts.id} asc`];
}

/** The list with every column worth having in a spreadsheet, in the order it is shown. */
function rowsFor(viewer: Viewer, state: ListState) {
  const open = openDealsBy(viewer.id);
  return db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      title: contacts.title,
      linkedinUrl: contacts.linkedinUrl,
      location: contacts.location,
      stage: contacts.lifecycleStage,
      leadSource: contacts.leadSource,
      tags: contacts.tags,
      score: contacts.score,
      ownerId: contacts.ownerId,
      lastContactedAt: contacts.lastContactedAt,
      lastReplyAt: contacts.lastReplyAt,
      createdAt: contacts.createdAt,
      notes: contacts.notes,
      custom: contacts.custom,
      organizationId: contacts.organizationId,
      company: organizations.name,
      companyDomain: organizations.domain,
      openDeals: sql<number>`coalesce(${open.openDeals}, 0)`,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(authUsers, eq(authUsers.id, contacts.ownerId))
    .leftJoin(open, eq(open.contactId, contacts.id))
    .where(whereFor(viewer, state, open))
    .orderBy(...orderFor(state, open));
}

export type ContactRow = Awaited<ReturnType<typeof rowsFor>>[number];

/** One page of the list and how many match in all. A page past the end gives the last one. */
export async function listContacts(viewer: Viewer, state: ListState, page: number) {
  const open = openDealsBy(viewer.id);
  const read = (n: number) => rowsFor(viewer, state).limit(CONTACTS_PER_PAGE).offset((n - 1) * CONTACTS_PER_PAGE);
  const [rows, [{ total }]] = await Promise.all([
    read(page),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .leftJoin(open, eq(open.contactId, contacts.id))
      .where(whereFor(viewer, state, open)),
  ]);
  const last = Math.max(1, Math.ceil(total / CONTACTS_PER_PAGE));
  return page <= last ? { rows, total, page } : { rows: await read(last), total, page: last };
}

/** Everyone on the list, for the export. */
export const allContacts = (viewer: Viewer, state: ListState) => rowsFor(viewer, state);

/** The ids of everyone on the list, for "select all". In the list's order, so that a long one is cut at its end. */
export async function matchingContactIds(viewer: Viewer, state: ListState): Promise<string[]> {
  const open = openDealsBy(viewer.id);
  const rows = await db
    .select({ id: contacts.id })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(authUsers, eq(authUsers.id, contacts.ownerId))
    .leftJoin(open, eq(open.contactId, contacts.id))
    .where(whereFor(viewer, state, open))
    .orderBy(...orderFor(state, open))
    .limit(MAX_SELECTION);
  return rows.map((r) => r.id);
}

/** One contact with the name of their company, or null. Cached for the request: the page and its title both ask. */
export const getContact = cache(async (workspaceId: string, id: string) => {
  const [row] = await db
    .select({
      ...getTableColumns(contacts),
      company: organizations.name,
      companyLogoUrl: organizations.logoUrl,
      companyDomain: organizations.domain,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
});

/** Every tag in use on contacts, for the filter and for suggestions. */
export async function contactTags(workspaceId: string): Promise<string[]> {
  const rows = await db
    .select({ tag: sql<string>`distinct unnest(${contacts.tags})` })
    .from(contacts)
    .where(eq(contacts.workspaceId, workspaceId));
  return rows.map((r) => r.tag).sort((a, b) => a.localeCompare(b, "en-GB"));
}

export async function getCompanyName(workspaceId: string, id: string): Promise<string | null> {
  const [row] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)));
  return row?.name ?? null;
}
