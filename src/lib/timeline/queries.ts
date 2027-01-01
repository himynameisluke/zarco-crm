import "server-only";
import { and, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities, contacts, deals, projects, quotes } from "@/lib/db/schema";
import { subjectHref, subjectNames, type SubjectRef, type SubjectType } from "@/lib/crm/subjects";
import { getWorkspaceMembers } from "@/lib/workspace/members";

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

export type TimelineFilter = { types?: TimelineItem["type"][]; authorId?: string };

/**
 * The history of a record together with everything under it. A company shows
 * what happened to its contacts, deals and projects; a contact shows their
 * deals too. Leave `subject` out for the whole workspace.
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
  const cursor = parseCursor(args.before);
  if (cursor) {
    where.push(
      or(
        lt(activities.occurredAt, cursor.at),
        and(eq(activities.occurredAt, cursor.at), sql`${activities.id} < ${cursor.id}`),
      ),
    );
  }

  const rows = await db
    .select()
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
        title: r.subject,
        body: r.body,
        occurredAt: r.occurredAt,
        author: members.find((m) => m.id === r.createdBy)?.name ?? null,
        authorId: r.createdBy,
        about: isThisPage || !name ? null : { name, href: subjectHref(ref) },
        metadata: (r.metadata ?? {}) as Record<string, unknown>,
      };
    }),
    nextCursor: rows.length > limit && last ? `${last.occurredAt.toISOString()}_${last.id}` : null,
  };
}

function parseCursor(cursor: string | null | undefined): { at: Date; id: string } | null {
  const [iso, id] = cursor?.split("_") ?? [];
  const at = new Date(iso ?? "");
  return id && /^[0-9a-f-]{36}$/i.test(id) && !Number.isNaN(at.getTime()) ? { at, id } : null;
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
    const [own, quoted] = await Promise.all([
      db.select({ id: deals.id }).from(deals)
        .where(and(eq(deals.workspaceId, workspaceId), eq(deals.primaryContactId, id))),
      db.select({ id: quotes.dealId }).from(quotes)
        .where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.contactId, id))),
    ]);
    return or(is(type, [id]), is("deal", ids([...own, ...quoted])));
  }
  if (type === "deal") {
    const delivered = await db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), eq(projects.dealId, id)));
    return or(is(type, [id]), is("project", ids(delivered)));
  }
  return is(type, [id]);
}
