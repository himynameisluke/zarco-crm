import "server-only";

import { db } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

type Tx = Pick<typeof db, "insert">;
type AuditEntry = Omit<typeof auditLog.$inferInsert, "id" | "createdAt">;

/**
 * Records a delete, a send, or a change to who has access. Pass the
 * transaction doing the work, so that neither happens without the other. A
 * bulk action passes one entry per record.
 */
export async function audit(entry: AuditEntry | AuditEntry[], tx: Tx = db): Promise<void> {
  const rows = [entry].flat().map((e) => ({ ...e, summary: e.summary.slice(0, 500) }));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(auditLog).values(rows.slice(i, i + 500));
}
