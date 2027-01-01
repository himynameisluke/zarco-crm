import "server-only";
import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, mailingListMembers, mailingLists, organizations, suppressions } from "@/lib/db/schema";
import type { MergeData, MergeKey } from "@/lib/email/merge";

import { filterConditions, parseFilters, type ListFilters } from "./filters";

// Who is on a list, and which of them can be emailed. Every count and every
// send asks here, so the number on the button is the number that goes out.

export type MailingList = typeof mailingLists.$inferSelect;

/** What decides who is in an audience: the members of a fixed list, filters, or people chosen one by one. */
export type AudienceSource = { listId: string } | { filters: ListFilters | null } | { contactIds: string[] };

export type Reach = "ok" | "no_address" | "opted_out" | "bounced";

export type AudienceCounts = {
  /** Everyone who matches. */
  total: number;
  /** How many emails would go out: one per address. */
  reachable: number;
  noAddress: number;
  optedOut: number;
  bounced: number;
  /** People left out because somebody else here has the same address. */
  sameAddress: number;
};

export const NOBODY: AudienceCounts = {
  total: 0, reachable: 0, noAddress: 0, optedOut: 0, bounced: 0, sameAddress: 0,
};

type Reader = Pick<typeof db, "select" | "selectDistinctOn">;

const address = sql<string>`lower(trim(${contacts.email}))`;
const LOOKS_LIKE_EMAIL = "^[^@[:space:]<>\",;]+@[^@[:space:]<>\",;]+\\.[^@[:space:]<>\",;]+$";
const reach = sql<Reach>`case
  when ${contacts.email} is null or ${address} !~ ${LOOKS_LIKE_EMAIL} then 'no_address'
  when ${suppressions.reason} is null then 'ok'
  when ${suppressions.reason} = 'bounced' then 'bounced'
  else 'opted_out' end`;

const optOutJoin = and(eq(suppressions.workspaceId, contacts.workspaceId), eq(suppressions.email, address));

export function sourceOf(list: MailingList): AudienceSource {
  return list.kind === "static" ? { listId: list.id } : { filters: parseFilters(list.filters) };
}

function inAudience(workspaceId: string, source: AudienceSource): SQL | undefined {
  const mine = eq(contacts.workspaceId, workspaceId);
  if ("listId" in source) {
    return and(
      mine,
      sql`exists (select 1 from ${mailingListMembers} where ${mailingListMembers.listId} = ${source.listId}
        and ${mailingListMembers.contactId} = ${contacts.id})`,
    );
  }
  if ("contactIds" in source) return and(mine, inArray(contacts.id, source.contactIds));
  // Filters we cannot read match nobody. Never everybody.
  return and(mine, ...(source.filters ? filterConditions(source.filters) : [sql`false`]));
}

export async function countAudience(workspaceId: string, source: AudienceSource): Promise<AudienceCounts> {
  const tally = (value: Reach) => sql<number>`(count(*) filter (where ${reach} = ${value}))::int`;
  const [row] = await db
    .select({
      total: count(),
      reachable: sql<number>`(count(distinct ${address}) filter (where ${reach} = 'ok'))::int`,
      ok: tally("ok"),
      noAddress: tally("no_address"),
      optedOut: tally("opted_out"),
      bounced: tally("bounced"),
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(suppressions, optOutJoin)
    .where(inAudience(workspaceId, source));
  const { ok, ...counts } = row;
  return { ...counts, sameAddress: ok - counts.reachable };
}

export type AudiencePerson = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  title: string | null;
  company: string | null;
  organizationId: string | null;
  reach: Reach;
};

const person = {
  id: contacts.id,
  firstName: contacts.firstName,
  lastName: contacts.lastName,
  email: contacts.email,
  title: contacts.title,
  company: organizations.name,
  organizationId: contacts.organizationId,
  reach,
};

/** The people in an audience, by name, a page at a time. */
export async function listAudience(
  workspaceId: string,
  source: AudienceSource,
  { query = "", reach: only, limit, offset = 0 }: { query?: string; reach?: Reach; limit: number; offset?: number },
): Promise<{ people: AudiencePerson[]; total: number }> {
  const pattern = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const where = and(
    inAudience(workspaceId, source),
    query.trim()
      ? sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}, ${contacts.email}, ${organizations.name}) ilike ${pattern}`
      : undefined,
    only ? sql`${reach} = ${only}` : undefined,
  );
  const [people, [{ total }]] = await Promise.all([
    db
      .select(person)
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .leftJoin(suppressions, optOutJoin)
      .where(where)
      .orderBy(asc(sql`lower(concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}, ${contacts.email}))`), asc(contacts.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ total: count() })
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .leftJoin(suppressions, optOutJoin)
      .where(where),
  ]);
  return { people, total };
}

/** Everyone an email would go to now: reachable, and one per address (the contact we have had longest). */
function recipientsQuery(reader: Reader, workspaceId: string, source: AudienceSource) {
  return reader
    .selectDistinctOn([address], {
      contactId: contacts.id,
      email: sql<string>`${address}`.as("address"),
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      title: contacts.title,
      company: sql<string | null>`${organizations.name}`.as("company"),
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(suppressions, optOutJoin)
    .where(and(inAudience(workspaceId, source), sql`${reach} = 'ok'`))
    .orderBy(address, asc(contacts.createdAt), asc(contacts.id));
}

export type Recipient = Awaited<ReturnType<typeof listRecipients>>[number];

export async function listRecipients(reader: Reader, workspaceId: string, source: AudienceSource) {
  return recipientsQuery(reader, workspaceId, source);
}

/** How many recipients would leave a gap where each of these fields is used. */
export async function countMissingFields(
  workspaceId: string,
  source: AudienceSource,
  fields: MergeKey[],
): Promise<Partial<Record<MergeKey, number>>> {
  if (fields.length === 0) return {};
  const r = recipientsQuery(db, workspaceId, source).as("r");
  const blank = (...columns: SQL[]) =>
    sql<number>`(count(*) filter (where trim(concat_ws('', ${sql.join(columns, sql`, `)})) = ''))::int`;
  const [row] = await db
    .select({
      first_name: blank(sql`${r.firstName}`),
      last_name: blank(sql`${r.lastName}`),
      full_name: blank(sql`${r.firstName}`, sql`${r.lastName}`),
      title: blank(sql`${r.title}`),
      company: blank(sql`${r.company}`),
    })
    .from(r);
  const all: Partial<Record<MergeKey, number>> = row;
  return Object.fromEntries(fields.map((f) => [f, all[f] ?? 0]));
}

/** What the merge fields say for one person. */
export function mergeDataFor(
  contact: { firstName: string | null; lastName: string | null; title: string | null; company: string | null },
  senderName: string | null,
): MergeData {
  return {
    first_name: contact.firstName,
    last_name: contact.lastName,
    full_name: [contact.firstName, contact.lastName].filter(Boolean).join(" "),
    title: contact.title,
    company: contact.company,
    sender_name: senderName,
  };
}

/** One contact as an audience sees them, or null if they are not in this workspace. */
export async function getAudiencePerson(workspaceId: string, contactId: string): Promise<AudiencePerson | null> {
  const [row] = await db
    .select(person)
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .leftJoin(suppressions, optOutJoin)
    .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.id, contactId)))
    .limit(1);
  return row ?? null;
}

/** True if this contact is in the audience just now. */
export async function isInAudience(workspaceId: string, source: AudienceSource, contactId: string): Promise<boolean> {
  const rows = await db
    .select({ id: contacts.id })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(inAudience(workspaceId, source), eq(contacts.id, contactId)))
    .limit(1);
  return rows.length > 0;
}

export async function getList(workspaceId: string, listId: string): Promise<MailingList | null> {
  const [list] = await db
    .select()
    .from(mailingLists)
    .where(and(eq(mailingLists.id, listId), eq(mailingLists.workspaceId, workspaceId)))
    .limit(1);
  return list ?? null;
}

/** Every list, for a dropdown. */
export async function listOptions(workspaceId: string) {
  return db
    .select({ id: mailingLists.id, name: mailingLists.name, kind: mailingLists.kind })
    .from(mailingLists)
    .where(eq(mailingLists.workspaceId, workspaceId))
    .orderBy(desc(mailingLists.updatedAt))
    .limit(500);
}
