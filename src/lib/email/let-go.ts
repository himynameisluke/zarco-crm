import "server-only";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

import type { db } from "@/lib/db";
import { emailSends, sequenceEnrollments } from "@/lib/db/schema";

import { UNSURE } from "./unconfirmed";

/**
 * Ends the sequences that go from these mailboxes, when they will not come
 * back, and those that go through Resend in the name of `userId`. Otherwise
 * the next step would go from somewhere else, or from somebody who has left.
 */
export async function endSequencesFrom(
  tx: Pick<typeof db, "select" | "update">,
  from: { workspaceId: string; mailboxIds: string[]; userId?: string },
  reason: string,
): Promise<void> {
  const { workspaceId, mailboxIds, userId } = from;
  const ended = await tx
    .update(sequenceEnrollments)
    .set({ status: "stopped", stoppedReason: reason, nextRunAt: null, finishedAt: new Date() })
    .where(
      and(
        eq(sequenceEnrollments.workspaceId, workspaceId),
        or(
          inArray(sequenceEnrollments.mailboxId, mailboxIds),
          userId ? and(isNull(sequenceEnrollments.mailboxId), eq(sequenceEnrollments.enrolledBy, userId)) : undefined,
        ),
        or(eq(sequenceEnrollments.status, "active"), eq(sequenceEnrollments.stoppedReason, UNSURE)),
      ),
    )
    .returning({ id: sequenceEnrollments.id });
  for (let i = 0; i < ended.length; i += 1000) {
    await tx
      .update(emailSends)
      .set({ status: "failed", failureReason: `Not sent: ${reason}` })
      .where(
        and(
          inArray(emailSends.enrollmentId, ended.slice(i, i + 1000).map((e) => e.id)),
          eq(emailSends.status, "queued"),
          isNull(emailSends.claimedAt),
        ),
      );
  }
}
