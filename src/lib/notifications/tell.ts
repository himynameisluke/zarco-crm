import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities, notifications } from "@/lib/db/schema";

import { deliveriesFor, toldKey, type JobEvent } from "./events";
import { notify } from "./notify";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const CHUNK = 500;

/**
 * Tells people what a job noticed and writes it on each company's timeline, once
 * for each event key. Takes the job's transaction, so that the job remembers an
 * event if and only if somebody was told.
 */
export async function tell(
  tx: Tx,
  args: {
    workspaceId: string;
    /** From getWorkspaceMembers(), read before the transaction began. */
    memberIds: string[];
    events: JobEvent[];
    summary: Parameters<typeof deliveriesFor>[3];
  },
): Promise<void> {
  const { workspaceId, memberIds, events, summary } = args;
  if (events.length === 0) return;

  const entries = events
    .filter((e) => e.organizationId && e.only !== "bell")
    .map((e) => ({
      workspaceId,
      type: "note" as const,
      source: "system" as const,
      subjectType: "organization" as const,
      subjectId: e.organizationId!,
      subject: e.title.slice(0, 200),
      body: e.body,
      metadata: e.metadata ?? {},
      externalId: e.key,
    }));
  for (let i = 0; i < entries.length; i += CHUNK) {
    await tx.insert(activities).values(entries.slice(i, i + CHUNK)).onConflictDoNothing();
  }

  const told = new Set<string>();
  for (let i = 0; i < events.length; i += CHUNK) {
    const keys = events.slice(i, i + CHUNK).map((e) => e.key);
    const rows = await tx
      .select({ userId: notifications.userId, key: notifications.dedupeKey })
      .from(notifications)
      .where(and(eq(notifications.workspaceId, workspaceId), inArray(notifications.dedupeKey, keys)));
    for (const row of rows) told.add(toldKey(row.userId, row.key!));
  }

  for (const { userId, messages, quiet } of deliveriesFor(events, memberIds, told, summary)) {
    const read = quiet.map(({ key, kind, title, body, href }) => ({
      workspaceId,
      userId,
      kind,
      title: title.slice(0, 200),
      body: body.slice(0, 500),
      href,
      dedupeKey: key,
      readAt: new Date(),
    }));
    for (let i = 0; i < read.length; i += CHUNK) {
      await tx.insert(notifications).values(read.slice(i, i + CHUNK)).onConflictDoNothing();
    }
    for (const { key, ...message } of messages) {
      await notify({ ...message, workspaceId, userIds: [userId], dedupeKey: key }, tx);
    }
  }
}
