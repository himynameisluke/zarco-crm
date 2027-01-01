import "server-only";
import { and, asc, eq, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { savedViews } from "@/lib/db/schema";
import type { CurrentWorkspace } from "@/lib/workspace/current";

type Who = Pick<CurrentWorkspace, "id" | "userId" | "role">;
type Entity = "contacts" | "organizations";

export type SavedView = {
  id: string;
  name: string;
  query: string;
  /** Everyone in the team sees it, and may rename it or change the list. */
  shared: boolean;
  /** Whether this person may stop sharing it, or delete it. */
  canRemove: boolean;
};

const mine = (who: Who) => eq(savedViews.userId, who.userId);
/** Their own, and the shared ones. */
const visible = (who: Who, entity: Entity) =>
  and(eq(savedViews.workspaceId, who.id), eq(savedViews.entity, entity), or(savedViews.shared, mine(who)));
/** Taking a view away from everyone is for whoever made it, or an admin. */
const removable = (who: Who) => (who.role === "member" ? mine(who) : undefined);

/** The saved views this person sees on a list. */
export async function getSavedViews(who: Who, entity: Entity): Promise<SavedView[]> {
  const rows = await db
    .select({ id: savedViews.id, name: savedViews.name, query: savedViews.query, shared: savedViews.shared, userId: savedViews.userId })
    .from(savedViews)
    .where(visible(who, entity))
    .orderBy(asc(savedViews.createdAt), asc(savedViews.id));
  return rows.map(({ userId, ...view }) => ({ ...view, canRemove: who.role !== "member" || userId === who.userId }));
}

export async function addSavedView(who: Who, entity: Entity, view: { name: string; shared: boolean; query: string }) {
  const [row] = await db
    .insert(savedViews)
    .values({ ...view, entity, workspaceId: who.id, userId: who.userId })
    .returning({ id: savedViews.id });
  return row.id;
}

/** Why a view was not changed: it is not there any more, or it is not this person's to take away. */
type Refused = "gone" | "notYours";

async function whyNot(who: Who, entity: Entity, id: string): Promise<Refused> {
  const [there] = await db.select({ id: savedViews.id }).from(savedViews).where(and(visible(who, entity), eq(savedViews.id, id)));
  return there ? "notYours" : "gone";
}

/** Changing who sees a view does not change who made it. */
export async function changeSavedView(
  who: Who,
  entity: Entity,
  id: string,
  { name, shared, query }: { name?: string; shared?: boolean; query?: string },
): Promise<Refused | null> {
  const [changed] = await db
    .update(savedViews)
    .set({
      name,
      query,
      shared,
      // One with no maker on record would be nobody's once it was not shared.
      ...(shared === false && { userId: sql`coalesce(${savedViews.userId}, ${who.userId})` }),
    })
    .where(
      and(
        visible(who, entity),
        eq(savedViews.id, id),
        shared === false ? or(eq(savedViews.shared, false), removable(who) ?? sql`true`) : undefined,
      ),
    )
    .returning({ id: savedViews.id });
  return changed ? null : whyNot(who, entity, id);
}

export async function deleteSavedView(who: Who, entity: Entity, id: string): Promise<Refused | null> {
  const [gone] = await db
    .delete(savedViews)
    .where(and(visible(who, entity), eq(savedViews.id, id), removable(who)))
    .returning({ id: savedViews.id });
  return gone ? null : whyNot(who, entity, id);
}
