import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";

/** The newest notifications for one person, and how many they have not read. */
export async function getNotifications(workspaceId: string, userId: string, limit = 20) {
  const mine = and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, userId));
  const [items, [unread]] = await Promise.all([
    db
      .select({
        id: notifications.id,
        kind: notifications.kind,
        title: notifications.title,
        body: notifications.body,
        href: notifications.href,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(mine)
      .orderBy(desc(notifications.createdAt))
      .limit(limit),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(mine, sql`${notifications.readAt} is null`)),
  ]);
  return { items, unread: unread?.n ?? 0 };
}

export type NotificationItem = Awaited<ReturnType<typeof getNotifications>>["items"][number];
