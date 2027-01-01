import "server-only";
import { and, count, desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { mailingListMembers, mailingLists, sequenceEnrollments, sequences, sequenceSteps } from "@/lib/db/schema";

import { isInAudience, sourceOf } from "./audience";

/** The lists a contact is on. A live list is asked whether they match just now. */
export async function listsOf(workspaceId: string, contactId: string) {
  const [lists, memberships] = await Promise.all([
    db.select().from(mailingLists).where(eq(mailingLists.workspaceId, workspaceId)).orderBy(mailingLists.name).limit(200),
    db
      .select({ listId: mailingListMembers.listId })
      .from(mailingListMembers)
      .where(and(eq(mailingListMembers.workspaceId, workspaceId), eq(mailingListMembers.contactId, contactId))),
  ]);
  const fixed = new Set(memberships.map((m) => m.listId));
  const on = await Promise.all(
    lists.map((list) => (list.kind === "static" ? fixed.has(list.id) : isInAudience(workspaceId, sourceOf(list), contactId))),
  );
  const brief = lists.map(({ id, name, kind }, i) => ({ id, name, isLive: kind === "dynamic", isOn: on[i] }));
  return {
    on: brief.filter((l) => l.isOn),
    /** Fixed lists they could be added to. */
    others: brief.filter((l) => !l.isOn && !l.isLive),
  };
}

/** Every time a contact was put through a sequence, latest first. */
export async function sequencesOf(workspaceId: string, contactId: string) {
  const stepCounts = db
    .select({ sequenceId: sequenceSteps.sequenceId, steps: count().as("steps") })
    .from(sequenceSteps)
    .groupBy(sequenceSteps.sequenceId)
    .as("step_counts");
  return db
    .select({ enrollment: sequenceEnrollments, name: sequences.name, sequenceStatus: sequences.status, steps: stepCounts.steps })
    .from(sequenceEnrollments)
    .innerJoin(sequences, eq(sequences.id, sequenceEnrollments.sequenceId))
    .leftJoin(stepCounts, eq(stepCounts.sequenceId, sequences.id))
    .where(and(eq(sequenceEnrollments.workspaceId, workspaceId), eq(sequenceEnrollments.contactId, contactId)))
    .orderBy(desc(sequenceEnrollments.createdAt))
    .limit(20);
}
