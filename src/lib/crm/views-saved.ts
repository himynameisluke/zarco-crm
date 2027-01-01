import "server-only";
import { and, asc, eq, isNull, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { savedViews } from "@/lib/db/schema";

import type { Viewer } from "./views";

export type SavedView = { id: string; name: string; query: string; shared: boolean };

/** The saved views this person sees on a list: their own and the shared ones. */
export async function getSavedViews(viewer: Viewer, entity: "contacts" | "organizations"): Promise<SavedView[]> {
  const rows = await db
    .select({ id: savedViews.id, name: savedViews.name, query: savedViews.query, userId: savedViews.userId })
    .from(savedViews)
    .where(
      and(
        eq(savedViews.workspaceId, viewer.id),
        eq(savedViews.entity, entity),
        or(isNull(savedViews.userId), eq(savedViews.userId, viewer.userId)),
      ),
    )
    .orderBy(asc(savedViews.createdAt), asc(savedViews.id));
  return rows.map(({ userId, ...view }) => ({ ...view, shared: userId === null }));
}
