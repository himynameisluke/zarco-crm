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

type Tx = Pick<typeof db, "insert">;

/**
 * Puts a notification in the bell. Never throws: a notification that fails to
 * send must not undo the work it is about.
 *
 * Except when it is given a transaction, for work that must not be recorded as
 * told when nobody was. Then it fails with the rest.
 */
export async function notify(args: NotifyArgs, tx?: Tx): Promise<void> {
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
    await (tx ?? db).insert(notifications).values(rows).onConflictDoNothing();
  } catch (error) {
    if (tx) throw error;
    console.error("notify failed", args.kind, error);
  }
}
