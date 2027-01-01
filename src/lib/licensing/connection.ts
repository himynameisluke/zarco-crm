import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { integrations } from "@/lib/db/schema";

import { readSyncState, type SyncState } from "./sync-state";

/**
 * Changes part of what the sync remembers. The row is locked while it is read
 * and written, so a sync running at the same time cannot put the old value back.
 */
export async function updateSyncState(workspaceId: string, change: (state: SyncState) => Partial<SyncState>) {
  const mine = and(eq(integrations.workspaceId, workspaceId), eq(integrations.provider, "licensing"));
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ syncState: integrations.syncState }).from(integrations).where(mine).for("update");
    if (!row) return;
    const state = readSyncState(row.syncState);
    await tx.update(integrations).set({ syncState: { ...state, ...change(state) } }).where(mine);
  });
}
