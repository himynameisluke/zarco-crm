"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export async function markNotificationRead(id: string) {
  const workspace = await requireCurrentWorkspace();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.id, id),
        eq(notifications.workspaceId, workspace.id),
        eq(notifications.userId, workspace.userId),
      ),
    );
  revalidatePath("/", "layout");
}

export async function markAllNotificationsRead() {
  const workspace = await requireCurrentWorkspace();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.workspaceId, workspace.id),
        eq(notifications.userId, workspace.userId),
        isNull(notifications.readAt),
      ),
    );
  revalidatePath("/", "layout");
}
