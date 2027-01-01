import "server-only";
import { cache } from "react";
import { and, eq, getTableColumns, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { authUsers, contacts, organizations } from "@/lib/db/schema";

import type { CurrencyTotals } from "./organizations-figures";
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
import { COMPANY_KINDS } from "./vocabulary";

// What the companies list, its export, "select all" and the company page read.
//
// Each figure is added up in a subquery of its own, one row per company, and
// then joined. Joining deals and contacts directly and summing counts every
// deal once per contact.

export const COMPANIES_PER_PAGE = 50;

const dealFigures = (workspaceId: string) =>
  db
    .select({
      organizationId: sql<string>`x.organization_id`.as("organization_id"),
      openDeals: sql<number>`sum(x.open_deals)::int`.as("open_deals"),
      wonDeals: sql<number>`sum(x.won_deals)::int`.as("won_deals"),
      // For sorting only: it adds currencies together. What is shown keeps them apart.
      openPence: sql<number>`sum(x.open_pence)`.as("open_pence"),
      openValue: sql<CurrencyTotals>`jsonb_object_agg(x.currency, x.open_pence)`.as("open_value"),
      wonValue: sql<CurrencyTotals>`jsonb_object_agg(x.currency, x.won_pence)`.as("won_value"),
    })
    .from(
      sql`(
        select d.organization_id, d.currency,
          count(*) filter (where d.stage not in ('won', 'lost')) as open_deals,
          count(*) filter (where d.stage = 'won') as won_deals,
          coalesce(sum(d.value_pence) filter (where d.stage not in ('won', 'lost')), 0) as open_pence,
          coalesce(sum(d.value_pence) filter (where d.stage = 'won'), 0) as won_pence
        from deals d
        where d.workspace_id = ${workspaceId} and d.organization_id is not null
        group by d.organization_id, d.currency
      ) x`,
    )
    .groupBy(sql`x.organization_id`)
    .as("deal_figures");

const peopleFigures = (workspaceId: string) =>
  db
    .select({
      organizationId: contacts.organizationId,
      people: sql<number>`count(*)::int`.as("people"),
      lastContactedAt: sql<Date | null>`max(${contacts.lastContactedAt})`.as("people_last_contacted_at"),
    })
    .from(contacts)
    .where(eq(contacts.workspaceId, workspaceId))
    .groupBy(contacts.organizationId)
    .as("people_figures");

type Figures = { deals: ReturnType<typeof dealFigures>; people: ReturnType<typeof peopleFigures> };
const figuresFor = (workspaceId: string): Figures => ({
  deals: dealFigures(workspaceId),
  people: peopleFigures(workspaceId),
});

/** The latest contact with the company itself or with anyone in it. */
const lastContacted = ({ people }: Figures) =>
  sql`greatest(${organizations.lastContactedAt}, ${people.lastContactedAt})`;

function whereFor(viewer: Viewer, { filters: f }: ListState, figures: Figures): SQL | undefined {
  return and(
    eq(organizations.workspaceId, viewer.id),
    searchFilter(
      f.q,
      [organizations.name, organizations.domain, organizations.phone, organizations.industry, organizations.city, organizations.companyNumber],
      organizations.phone,
    ),
    valueFilter(organizations.kind, f.kind),
    ownerFilter(organizations.ownerId, f.owner, viewer.userId),
    tagFilter(organizations.tags, f.tag),
    valueFilter(organizations.leadSource, f.source),
    valueFilter(organizations.parentId, f.parent),
    contactedFilter(lastContacted(figures), f.contacted),
    f.deal === "yes"
      ? sql`${figures.deals.openDeals} > 0`
      : f.deal === "no"
        ? sql`coalesce(${figures.deals.openDeals}, 0) = 0`
        : undefined,
  );
}

function orderFor({ sort, dir }: ListState, figures: Figures): SQL[] {
  const column: Record<string, SQL> = {
    name: alphabetical(organizations.name),
    kind: vocabularyOrder(organizations.kind, COMPANY_KINDS.map((k) => k.value)),
    industry: alphabetical(organizations.industry),
    people: sql`${figures.people.people}`,
    pipeline: sql`nullif(${figures.deals.openPence}, 0)`,
    owner: alphabetical(authUsers.email),
    contacted: lastContacted(figures),
    updated: sql`${organizations.updatedAt}`,
  };
  // The id settles ties, so no company is on two pages or on none.
  return [ordered(column[sort] ?? column.updated, dir), sql`${organizations.id} asc`];
}

/** The list with every column worth having in a spreadsheet, in the order it is shown. */
function rowsFor(viewer: Viewer, state: ListState) {
  const figures = figuresFor(viewer.id);
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      domain: organizations.domain,
      website: organizations.website,
      logoUrl: organizations.logoUrl,
      kind: organizations.kind,
      industry: organizations.industry,
      employeeCount: organizations.employeeCount,
      phone: organizations.phone,
      addressLine: organizations.addressLine,
      city: organizations.city,
      postcode: organizations.postcode,
      country: organizations.country,
      companyNumber: organizations.companyNumber,
      linkedinUrl: organizations.linkedinUrl,
      annualRevenuePence: organizations.annualRevenuePence,
      leadSource: organizations.leadSource,
      tags: organizations.tags,
      ownerId: organizations.ownerId,
      description: organizations.description,
      notes: organizations.notes,
      custom: organizations.custom,
      createdAt: organizations.createdAt,
      ...figureColumns(figures),
    })
    .from(organizations)
    .leftJoin(authUsers, eq(authUsers.id, organizations.ownerId))
    .leftJoin(figures.deals, eq(figures.deals.organizationId, organizations.id))
    .leftJoin(figures.people, eq(figures.people.organizationId, organizations.id))
    .where(whereFor(viewer, state, figures))
    .orderBy(...orderFor(state, figures));
}

const figureColumns = (figures: Figures) => ({
  people: sql<number>`coalesce(${figures.people.people}, 0)`,
  openDeals: sql<number>`coalesce(${figures.deals.openDeals}, 0)`,
  wonDeals: sql<number>`coalesce(${figures.deals.wonDeals}, 0)`,
  openValue: figures.deals.openValue,
  wonValue: figures.deals.wonValue,
  lastContactedAt: sql<Date | null>`${lastContacted(figures)}`.mapWith(organizations.lastContactedAt),
});

export type CompanyRow = Awaited<ReturnType<typeof rowsFor>>[number];

/** One page of the list and how many match in all. A page past the end gives the last one. */
export async function listCompanies(viewer: Viewer, state: ListState, page: number) {
  const read = (n: number) => rowsFor(viewer, state).limit(COMPANIES_PER_PAGE).offset((n - 1) * COMPANIES_PER_PAGE);
  const [rows, total] = await Promise.all([read(page), countCompanies(viewer, state)]);
  const last = Math.max(1, Math.ceil(total / COMPANIES_PER_PAGE));
  return page <= last ? { rows, total, page } : { rows: await read(last), total, page: last };
}

async function countCompanies(viewer: Viewer, state: ListState): Promise<number> {
  const figures = figuresFor(viewer.id);
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(organizations)
    .leftJoin(figures.deals, eq(figures.deals.organizationId, organizations.id))
    .leftJoin(figures.people, eq(figures.people.organizationId, organizations.id))
    .where(whereFor(viewer, state, figures));
  return total;
}

/** Every company on the list, for the export. */
export const allCompanies = (viewer: Viewer, state: ListState) => rowsFor(viewer, state);

/** The ids of every company on the list, for "select all". In the list's order, so that a long one is cut at its end. */
export async function matchingCompanyIds(viewer: Viewer, state: ListState): Promise<string[]> {
  const figures = figuresFor(viewer.id);
  const rows = await db
    .select({ id: organizations.id })
    .from(organizations)
    .leftJoin(authUsers, eq(authUsers.id, organizations.ownerId))
    .leftJoin(figures.deals, eq(figures.deals.organizationId, organizations.id))
    .leftJoin(figures.people, eq(figures.people.organizationId, organizations.id))
    .where(whereFor(viewer, state, figures))
    .orderBy(...orderFor(state, figures))
    .limit(MAX_SELECTION);
  return rows.map((r) => r.id);
}

/** One company with the name of the one it belongs to, or null. Cached for the request. */
export const getCompany = cache(async (workspaceId: string, id: string) => {
  const [row] = await db
    .select({
      ...getTableColumns(organizations),
      parentName: sql<string | null>`(select p.name from organizations p where p.id = organizations.parent_id)`,
    })
    .from(organizations)
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
});

/** The same figures as the list, for one company's page. */
export async function getCompanyFigures(workspaceId: string, id: string) {
  const figures = figuresFor(workspaceId);
  const [row] = await db
    .select(figureColumns(figures))
    .from(organizations)
    .leftJoin(figures.deals, eq(figures.deals.organizationId, organizations.id))
    .leftJoin(figures.people, eq(figures.people.organizationId, organizations.id))
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)));
  return row;
}

/** Every tag in use on companies, for the filter and for suggestions. */
export async function companyTags(workspaceId: string): Promise<string[]> {
  const rows = await db
    .select({ tag: sql<string>`distinct unnest(${organizations.tags})` })
    .from(organizations)
    .where(eq(organizations.workspaceId, workspaceId));
  return rows.map((r) => r.tag).sort((a, b) => a.localeCompare(b, "en-GB"));
}
