import "server-only";
import { and, count, desc, eq, sql } from "drizzle-orm";

import { subjectHref, subjectNames, type SubjectRef } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities, inboxItems } from "@/lib/db/schema";

// Things other tools leave for a person to file: call transcripts and notes
// that could not be matched to a record.

export type TriageStatus = "pending" | "processed" | "dismissed";
type Item = typeof inboxItems.$inferSelect;

export const TRIAGE_PAGE = 30;

const TYPE_LABEL: Record<Item["type"], string> = {
  transcript: "Call transcript",
  email: "Email",
  mcp_suggestion: "Suggestion",
  bounce: "Bounced email",
  other: "Note",
};
const SOURCE_LABEL: Record<Item["source"], string> = {
  granola: "Granola",
  outlook: "Outlook",
  resend: "Resend",
  mcp: "an assistant",
  system: "the CRM",
};

export async function listTriage(workspaceId: string, status: TriageStatus, page: number) {
  const where = and(eq(inboxItems.workspaceId, workspaceId), eq(inboxItems.status, status));
  const newest = status === "pending" ? inboxItems.receivedAt : inboxItems.processedAt;
  const [rows, [total]] = await Promise.all([
    db
      .select({ item: inboxItems, subjectType: activities.subjectType, subjectId: activities.subjectId })
      .from(inboxItems)
      .leftJoin(
        activities,
        and(eq(activities.id, inboxItems.processedIntoActivityId), eq(activities.workspaceId, workspaceId)),
      )
      .where(where)
      .orderBy(sql`${newest} desc nulls last`, desc(inboxItems.id))
      .limit(TRIAGE_PAGE)
      .offset((page - 1) * TRIAGE_PAGE),
    db.select({ n: count() }).from(inboxItems).where(where),
  ]);
  const names = await subjectNames(workspaceId, rows.map((r) => ({ type: r.subjectType, id: r.subjectId })));
  return {
    total: total.n,
    items: rows.map(({ item, subjectType, subjectId }) => {
      const name = names.get(`${subjectType}:${subjectId}`);
      return {
        id: item.id,
        title: item.title,
        body: item.body,
        receivedAt: item.receivedAt,
        processedAt: item.processedAt,
        label: `${TYPE_LABEL[item.type]} from ${SOURCE_LABEL[item.source]}`,
        /** What it most likely is, to start the form with. */
        logAs: item.type === "transcript" ? ("meeting" as const) : item.type === "email" ? ("email" as const) : ("note" as const),
        filedUnder:
          name && subjectType && subjectId ? { name, href: subjectHref({ type: subjectType, id: subjectId }) } : null,
      };
    }),
  };
}
export type TriageItem = Awaited<ReturnType<typeof listTriage>>["items"][number];

const mine = (workspaceId: string, itemId: string) => and(eq(inboxItems.id, itemId), eq(inboxItems.workspaceId, workspaceId));

/** Puts an item on a record's timeline. False if somebody else has dealt with it already. */
export async function fileItem(
  who: { workspaceId: string; userId: string },
  itemId: string,
  subject: SubjectRef,
  logAs: "email" | "call" | "meeting" | "note",
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Taken first, so that of two people filing it at once only one goes on to log it.
    const [item] = await tx
      .update(inboxItems)
      .set({ status: "processed", processedAt: new Date() })
      .where(and(mine(who.workspaceId, itemId), eq(inboxItems.status, "pending")))
      .returning();
    if (!item) return false;
    const sources = { granola: "granola", mcp: "mcp", outlook: "email_sync", resend: "system", system: "system" } as const;
    const [activity] = await tx
      .insert(activities)
      .values({
        workspaceId: who.workspaceId,
        type: logAs,
        source: sources[item.source],
        subjectType: subject.type,
        subjectId: subject.id,
        subject: item.title,
        body: item.body,
        metadata: item.metadata as Record<string, unknown>,
        occurredAt: item.receivedAt,
        createdBy: who.userId,
      })
      .returning({ id: activities.id });
    await tx.update(inboxItems).set({ processedIntoActivityId: activity.id }).where(mine(who.workspaceId, itemId));
    return true;
  });
}

/** Dismisses an item or puts it back. False if it is no longer where it was. */
export async function setDismissed(workspaceId: string, itemId: string, dismissed: boolean): Promise<boolean> {
  const rows = await db
    .update(inboxItems)
    .set(dismissed ? { status: "dismissed", processedAt: new Date() } : { status: "pending", processedAt: null })
    .where(and(mine(workspaceId, itemId), eq(inboxItems.status, dismissed ? "pending" : "dismissed")))
    .returning({ id: inboxItems.id });
  return rows.length > 0;
}
