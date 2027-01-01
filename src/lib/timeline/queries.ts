import "server-only";
import { and, desc, eq, getTableColumns, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities, contacts, dealContacts, deals, projects, quotes } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";
import { subjectHref, subjectNames, type SubjectRef, type SubjectType } from "@/lib/crm/subjects";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { plainTitle } from "./words";

export type TimelineItem = {
  id: string;
  type: (typeof activities.$inferSelect)["type"];
  source: (typeof activities.$inferSelect)["source"];
  title: string | null;
  body: string | null;
  occurredAt: Date;
  /** Who did it, or null for the system or a person who has left. */
  author: string | null;
  authorId: string | null;
  /** What it is about, when that is not the page you are on. */
  about: { name: string; href: string } | null;
  metadata: Record<string, unknown>;
};

export type TimelineFilter = {
  types?: TimelineItem["type"][];
  authorId?: string;
  source?: TimelineItem["source"];
  /** From this moment on. */
  from?: Date;
  /** Up to this moment, but not at it. */
  until?: Date;
};

/**
 * The history of a record together with everything under it. A company shows
 * what happened to its contacts, deals and projects; a contact shows
 * every deal they are on. Leave `subject` out for the whole workspace.
 *
 * Pass `before` (the last item's date and id, see nextCursor) for older items.
 */
export async function getTimeline(args: {
  workspaceId: string;
  subject?: SubjectRef;
  filter?: TimelineFilter;
  limit?: number;
  before?: string | null;
}): Promise<{ items: TimelineItem[]; nextCursor: string | null }> {
  const { workspaceId, subject, filter } = args;
  const limit = args.limit ?? 30;

  const where: (SQL | undefined)[] = [eq(activities.workspaceId, workspaceId)];
  if (subject) where.push(await aboutAny(workspaceId, subject));
  if (filter?.types?.length) where.push(inArray(activities.type, filter.types));
  if (filter?.authorId) where.push(eq(activities.createdBy, filter.authorId));
  if (filter?.source) where.push(eq(activities.source, filter.source));
  if (filter?.from) where.push(gte(activities.occurredAt, filter.from));
  if (filter?.until) where.push(lt(activities.occurredAt, filter.until));
  const cursor = parseCursor(args.before);
  if (cursor) {
    where.push(sql`(${activities.occurredAt}, ${activities.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
  }

  const rows = await db
    // The time as text, because a Date drops the microseconds and the next
    // page would then miss whatever happened in the same millisecond.
    .select({ ...getTableColumns(activities), at: sql<string>`to_char(${activities.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
    .from(activities)
    .where(and(...where))
    .orderBy(desc(activities.occurredAt), desc(activities.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);

  const [names, members] = await Promise.all([
    subjectNames(workspaceId, page.map((r) => ({ type: r.subjectType as SubjectType, id: r.subjectId }))),
    getWorkspaceMembers(workspaceId),
  ]);
  const last = page.at(-1);
  return {
    items: page.map((r) => {
      const ref = { type: r.subjectType as SubjectType, id: r.subjectId };
      const name = names.get(`${ref.type}:${ref.id}`);
      const isThisPage = subject?.type === ref.type && subject.id === ref.id;
      return {
        id: r.id,
        type: r.type,
        source: r.source,
        title: plainTitle(r.subject),
        body: r.body,
        occurredAt: r.occurredAt,
        author: members.find((m) => m.id === r.createdBy)?.name ?? null,
        authorId: r.createdBy,
        about: isThisPage || !name ? null : { name, href: subjectHref(ref) },
        metadata: (r.metadata ?? {}) as Record<string, unknown>,
      };
    }),
    nextCursor: rows.length > limit && last ? `${last.at}_${last.id}` : null,
  };
}

function parseCursor(cursor: string | null | undefined): { at: string; id: string } | null {
  const [at, id] = cursor?.split("_") ?? [];
  // There and back again, because a Date reads 30 February as 2 March and Postgres refuses it.
  const date = new Date(/^[12]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(at ?? "") ? at : "");
  const isTime = !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 19) === at.slice(0, 19);
  return isTime && isUuid(id) ? { at, id } : null;
}

/** Activities about this record or anything that belongs to it. */
async function aboutAny(workspaceId: string, { type, id }: SubjectRef): Promise<SQL | undefined> {
  const is = (t: SubjectType, ids: string[]) =>
    ids.length ? and(eq(activities.subjectType, t), inArray(activities.subjectId, ids)) : undefined;
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  if (type === "organization") {
    const [people, orgDeals, orgProjects] = await Promise.all([
      db.select({ id: contacts.id }).from(contacts)
        .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.organizationId, id))),
      db.select({ id: deals.id }).from(deals)
        .where(and(eq(deals.workspaceId, workspaceId), eq(deals.organizationId, id))),
      db.select({ id: projects.id }).from(projects)
        .where(and(eq(projects.workspaceId, workspaceId), eq(projects.organizationId, id))),
    ]);
    return or(is(type, [id]), is("contact", ids(people)), is("deal", ids(orgDeals)), is("project", ids(orgProjects)));
  }
  if (type === "contact") {
    const [own, involved, quoted] = await Promise.all([
      db.select({ id: deals.id }).from(deals)
        .where(and(eq(deals.workspaceId, workspaceId), eq(deals.primaryContactId, id))),
      db.select({ id: deals.id }).from(dealContacts).innerJoin(deals, eq(deals.id, dealContacts.dealId))
        .where(and(eq(deals.workspaceId, workspaceId), eq(dealContacts.contactId, id))),
      db.select({ id: quotes.dealId }).from(quotes)
        .where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.contactId, id))),
    ]);
    return or(is(type, [id]), is("deal", [...new Set(ids([...own, ...involved, ...quoted]))]));
  }
  if (type === "deal") {
    const delivered = await db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.dealId, id)));
    return or(is(type, [id]), is("project", ids(delivered)));
  }
  return is(type, [id]);
}
