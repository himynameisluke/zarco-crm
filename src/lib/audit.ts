import "server-only";

import { db } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

type Tx = Pick<typeof db, "insert">;

/**
 * Records a delete, a send, or a change to who has access. Pass the
 * transaction doing the work, so that neither happens without the other.
 */
export async function audit(
  entry: Omit<typeof auditLog.$inferInsert, "id" | "createdAt">,
  tx: Tx = db,
): Promise<void> {
  await tx.insert(auditLog).values({ ...entry, summary: entry.summary.slice(0, 500) });
}
