import "server-only";
import { and, count, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities } from "@/lib/db/schema";

import type { StageMoveRecord } from "./metrics";
import type { Dates } from "./period";

/** Every stage change on deals, from their timelines. */
export async function getStageMoves(workspaceId: string): Promise<StageMoveRecord[]> {
  const rows = await db
    .select({ dealId: activities.subjectId, metadata: activities.metadata })
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, workspaceId),
        eq(activities.type, "status_change"),
        eq(activities.subjectType, "deal"),
      ),
    );
  return rows.map(({ dealId, metadata }) => {
    const { fromStage, toStage } = (metadata ?? {}) as Record<string, unknown>;
    return { dealId, fromStage, toStage };
  });
}

const COUNTED = ["call", "meeting", "email", "note", "task_completed", "quote_sent", "status_change"] as const;
export type CountedActivity = (typeof COUNTED)[number];

/** What each person did between two UK dates, as counts per kind of activity. */
export async function getActivityByPerson(
  workspaceId: string,
  { from, to }: Dates,
): Promise<Map<string, Partial<Record<CountedActivity, number>>>> {
  const day = sql`(${activities.occurredAt} at time zone 'Europe/London')::date`;
  const rows = await db
    .select({ userId: activities.createdBy, type: activities.type, n: count() })
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, workspaceId),
        isNotNull(activities.createdBy),
        inArray(activities.type, [...COUNTED]),
        // The first lets the index narrow it down. The second is exact.
        gte(activities.occurredAt, sql`${from}::date - 1`),
        sql`${day} between ${from}::date and ${to}::date`,
      ),
    )
    .groupBy(activities.createdBy, activities.type);
  const people = new Map<string, Partial<Record<CountedActivity, number>>>();
  for (const row of rows) {
    if (row.userId) people.set(row.userId, { ...people.get(row.userId), [row.type]: row.n });
  }
  return people;
}
