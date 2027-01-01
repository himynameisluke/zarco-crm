import "server-only";
import { and, count, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { COMPANY_KINDS, LEAD_SOURCES, LIFECYCLE_STAGES } from "@/lib/crm/vocabulary";
import { db } from "@/lib/db";
import { contacts, emailCampaigns, mailingListMembers, mailingLists, organizations } from "@/lib/db/schema";
import { attachContacts } from "@/lib/email/threads";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import type { PastedPerson } from "./addresses";
import { countAudience, sourceOf } from "./audience";
import { NO_OWNER } from "./filters";

type Option = { value: string; label: string };
export type FilterOptions = Record<
  "stages" | "tags" | "companyKinds" | "companyTags" | "industries" | "leadSources" | "owners",
  Option[]
>;

const same = (values: string[]): Option[] => values.map((v) => ({ value: v, label: v }));
const plain = (terms: readonly { value: string; label: string }[]): Option[] =>
  terms.map(({ value, label }) => ({ value, label }));

/** What each filter of a live list can be set to, from what is in the CRM. */
export async function getFilterOptions(workspaceId: string): Promise<FilterOptions> {
  const tags = async (table: typeof contacts | typeof organizations) => {
    const rows = await db.execute<{ tag: string }>(
      sql`select distinct unnest(${table.tags}) as tag from ${table} where ${table.workspaceId} = ${workspaceId} order by 1 limit 500`,
    );
    return rows.map((r) => r.tag);
  };
  const [contactTags, companyTags, industries, members] = await Promise.all([
    tags(contacts),
    tags(organizations),
    db
      .selectDistinct({ industry: organizations.industry })
      .from(organizations)
      .where(and(eq(organizations.workspaceId, workspaceId), isNotNull(organizations.industry)))
      .orderBy(organizations.industry)
      .limit(500),
    getWorkspaceMembers(workspaceId),
  ]);
  return {
    stages: plain(LIFECYCLE_STAGES),
    tags: same(contactTags),
    companyKinds: plain(COMPANY_KINDS),
    companyTags: same(companyTags),
    industries: same(industries.map((r) => r.industry ?? "").filter((v) => v.trim())),
    leadSources: plain(LEAD_SOURCES),
    owners: [...members.map((m) => ({ value: m.id, label: m.name })), { value: NO_OWNER, label: "Nobody" }],
  };
}

export async function ownerNames(workspaceId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await getWorkspaceMembers(workspaceId)).map((m) => [m.id, m.name]));
}

/** A page of lists, each with how many people it holds now. */
export async function listLists(
  workspaceId: string,
  { query, kind, limit, offset }: { query: string; kind?: "static" | "dynamic"; limit: number; offset: number },
) {
  const where: SQL | undefined = and(
    eq(mailingLists.workspaceId, workspaceId),
    kind ? eq(mailingLists.kind, kind) : undefined,
    query
      ? sql`concat_ws(' ', ${mailingLists.name}, ${mailingLists.description}) ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`
      : undefined,
  );
  const [lists, total] = await Promise.all([
    db.select().from(mailingLists).where(where).orderBy(desc(mailingLists.updatedAt)).limit(limit).offset(offset),
    db.$count(mailingLists, where),
  ]);
  const counts = await Promise.all(lists.map((list) => countAudience(workspaceId, sourceOf(list))));
  return { lists: lists.map((list, i) => ({ list, counts: counts[i] })), total };
}

/** Campaigns still to go that depend on a list. */
export async function unsentCampaignsUsing(workspaceId: string, listId: string) {
  return db
    .select({ id: emailCampaigns.id, name: emailCampaigns.name, status: emailCampaigns.status })
    .from(emailCampaigns)
    .where(
      and(
        eq(emailCampaigns.workspaceId, workspaceId),
        eq(emailCampaigns.listId, listId),
        inArray(emailCampaigns.status, ["draft", "scheduled"]),
      ),
    )
    .orderBy(emailCampaigns.name)
    .limit(50);
}

type Writer = Pick<typeof db, "insert" | "select" | "update">;

/** Puts contacts on a fixed list, leaving out ids that are not ours. Returns how many were not on it. */
export async function addMembers(
  tx: Writer,
  args: { workspaceId: string; listId: string; contactIds: string[]; userId: string },
): Promise<number> {
  const ids = [...new Set(args.contactIds)];
  let added = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    const own = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, args.workspaceId), inArray(contacts.id, ids.slice(i, i + 1000))));
    if (own.length === 0) continue;
    const rows = await tx
      .insert(mailingListMembers)
      .values(own.map(({ id }) => ({ workspaceId: args.workspaceId, listId: args.listId, contactId: id, addedBy: args.userId })))
      .onConflictDoNothing()
      .returning({ contactId: mailingListMembers.contactId });
    added += rows.length;
  }
  if (added > 0) {
    await tx.update(mailingLists).set({ updatedAt: new Date() }).where(eq(mailingLists.id, args.listId));
  }
  return added;
}

const emailOf = (column: PgColumn) => sql<string>`lower(trim(${column}))`;

/** The contacts behind some addresses. An address two contacts share gives the one we have had longest. */
export async function contactsByEmail(
  reader: Pick<typeof db, "selectDistinctOn">,
  workspaceId: string,
  emails: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < emails.length; i += 1000) {
    const rows = await reader
      .selectDistinctOn([emailOf(contacts.email)], { email: emailOf(contacts.email), id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), inArray(emailOf(contacts.email), emails.slice(i, i + 1000))))
      .orderBy(emailOf(contacts.email), contacts.createdAt);
    for (const row of rows) found.set(row.email, row.id);
  }
  return found;
}

/** Puts pasted addresses on a list, creating a contact for each one we do not know if asked to. */
export async function addPasted(args: {
  workspaceId: string;
  listId: string;
  userId: string;
  people: PastedPerson[];
  createUnknown: boolean;
}): Promise<{ added: number; created: number; unknown: number }> {
  const { workspaceId, userId, people, createUnknown } = args;
  const created: string[] = [];
  const result = await db.transaction(async (tx) => {
    const known = await contactsByEmail(tx, workspaceId, people.map((p) => p.email));
    const unknown = people.filter((p) => !known.has(p.email));
    const ids = people.map((p) => known.get(p.email)).filter((id): id is string => Boolean(id));
    if (createUnknown) {
      for (let i = 0; i < unknown.length; i += 500) {
        const rows = await tx
          .insert(contacts)
          .values(
            unknown.slice(i, i + 500).map((p) => ({
              workspaceId, email: p.email, firstName: p.firstName, lastName: p.lastName, ownerId: userId,
            })),
          )
          .returning({ id: contacts.id });
        created.push(...rows.map((r) => r.id));
      }
      ids.push(...created);
    }
    const added = await addMembers(tx, { workspaceId, listId: args.listId, contactIds: ids, userId });
    return { added, created: created.length, unknown: createUnknown ? 0 : unknown.length };
  });
  await attachContacts(workspaceId, created);
  return result;
}

/** Creates a fixed list with these people on it. */
export async function createListOf(args: {
  workspaceId: string;
  userId: string;
  name: string;
  description?: string | null;
  contactIds: string[];
}): Promise<{ id: string; added: number }> {
  return db.transaction(async (tx) => {
    const [list] = await tx
      .insert(mailingLists)
      .values({
        workspaceId: args.workspaceId,
        name: args.name.slice(0, 120),
        description: args.description ?? null,
        kind: "static",
        createdBy: args.userId,
      })
      .returning({ id: mailingLists.id });
    return { id: list.id, added: await addMembers(tx, { ...args, listId: list.id }) };
  });
}

/** How many lists there are, to tell an empty page from a filtered one. */
export async function countLists(workspaceId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(mailingLists).where(eq(mailingLists.workspaceId, workspaceId));
  return row.n;
}
