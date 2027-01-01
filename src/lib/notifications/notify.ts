import "server-only";

import { db } from "@/lib/db";
import { notifications, type NotificationKind } from "@/lib/db/schema";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type NotifyArgs = {
  workspaceId: string;
  /** Who should see it. Leave out to tell everyone in the workspace. */
  userIds?: Array<string | null | undefined>;
  /** Left out of the recipients: people do not need telling what they just did. */
  exceptUserId?: string | null;
  kind: NotificationKind;
  title: string;
  body?: string | null;
  /** In-app path to open, such as `/deals/<id>`. */
  href?: string | null;
  /**
   * Identifies the event. A second notify() with the same key does nothing for
   * anyone who already has it, so a job can safely run again.
   */
  dedupeKey?: string;
};

/**
 * Puts a notification in the bell. Never throws: a notification that fails to
 * send must not undo the work it is about.
 */
export async function notify(args: NotifyArgs): Promise<void> {
  try {
    const given = args.userIds?.filter((id): id is string => Boolean(id));
    const recipients =
      given ?? (await getWorkspaceMembers(args.workspaceId)).map((member) => member.id);
    const rows = [...new Set(recipients)]
      .filter((id) => id !== args.exceptUserId)
      .map((userId) => ({
        workspaceId: args.workspaceId,
        userId,
        kind: args.kind,
        title: args.title.slice(0, 200),
        body: args.body?.slice(0, 500) ?? null,
        href: args.href ?? null,
        dedupeKey: args.dedupeKey ?? null,
      }));
    if (rows.length === 0) return;
    await db.insert(notifications).values(rows).onConflictDoNothing();
  } catch (error) {
    console.error("notify failed", args.kind, error);
  }
}
