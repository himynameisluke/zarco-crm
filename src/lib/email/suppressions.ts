import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { suppressions } from "@/lib/db/schema";

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export type SuppressionReason = (typeof suppressions.$inferSelect)["reason"];
type Reason = SuppressionReason;

/** Stops all marketing to an address. The first reason recorded is kept. */
export async function suppress(
  args: {
    workspaceId: string;
    email: string;
    reason: Reason;
    detail?: string | null;
    userId?: string | null;
  },
  tx: Pick<typeof db, "insert"> = db,
) {
  await tx
    .insert(suppressions)
    .values({
      workspaceId: args.workspaceId,
      email: normaliseEmail(args.email),
      reason: args.reason,
      detail: args.detail?.slice(0, 300) ?? null,
      createdBy: args.userId ?? null,
    })
    .onConflictDoNothing();
}

/** Which of these addresses must not get marketing, and why. Keys are lower-case. */
export async function findSuppressed(
  workspaceId: string,
  emails: string[],
): Promise<Map<string, Reason>> {
  const wanted = [...new Set(emails.map(normaliseEmail))];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ email: suppressions.email, reason: suppressions.reason })
    .from(suppressions)
    .where(and(eq(suppressions.workspaceId, workspaceId), inArray(suppressions.email, wanted)));
  return new Map(rows.map((r) => [r.email, r.reason]));
}

/** SQL for "this address may be marketed to", for use inside a contact query. */
export const notSuppressedSql = (workspaceId: string, emailColumn: unknown) =>
  sql`not exists (select 1 from ${suppressions} s where s.workspace_id = ${workspaceId}
    and s.email = lower(trim(${emailColumn})))`;
