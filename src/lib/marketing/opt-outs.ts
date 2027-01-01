import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { contacts, sequenceEnrollments, suppressions } from "@/lib/db/schema";
import { normaliseEmail, type SuppressionReason } from "@/lib/email/suppressions";

export const OPT_OUT_REASONS: Record<SuppressionReason, string> = {
  unsubscribed: "Unsubscribed",
  bounced: "Address bounced",
  complained: "Marked us as spam",
  manual: "Added by hand",
};
export type OptOutReason = SuppressionReason;

/** A page of opted-out addresses, newest first, each with the contact it belongs to if we know one. */
export async function listOptOuts(
  workspaceId: string,
  { query, reason, limit, offset }: { query: string; reason?: OptOutReason; limit: number; offset: number },
) {
  const where = and(
    eq(suppressions.workspaceId, workspaceId),
    reason ? eq(suppressions.reason, reason) : undefined,
    query
      ? sql`concat_ws(' ', ${suppressions.email}, ${suppressions.detail}) ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`
      : undefined,
  );
  const [rows, total] = await Promise.all([
    db
      .select({
        id: suppressions.id,
        email: suppressions.email,
        reason: suppressions.reason,
        detail: suppressions.detail,
        createdAt: suppressions.createdAt,
        // Written out, because drizzle leaves the table off columns when there is only one in the query.
        contactId: sql<string | null>`(select c.id from contacts c
          where c.workspace_id = suppressions.workspace_id and lower(trim(c.email)) = suppressions.email
          order by c.created_at limit 1)`,
      })
      .from(suppressions)
      .where(where)
      .orderBy(desc(suppressions.createdAt), suppressions.id)
      .limit(limit)
      .offset(offset),
    db.$count(suppressions, where),
  ]);
  return { rows, total };
}

/**
 * Opts people out by hand. Also ends any sequence they are in, as their own
 * "unsubscribe" would. Returns how many were not opted out already.
 */
export async function optOut(args: {
  workspaceId: string;
  emails: string[];
  detail: string | null;
  userId: string;
}): Promise<number> {
  const emails = [...new Set(args.emails.map(normaliseEmail))];
  if (emails.length === 0) return 0;
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(suppressions)
      .values(
        emails.map((email) => ({
          workspaceId: args.workspaceId,
          email,
          reason: "manual" as const,
          detail: args.detail?.slice(0, 300) || null,
          createdBy: args.userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: suppressions.id });
    await tx
      .update(sequenceEnrollments)
      .set({ status: "stopped", stoppedReason: "unsubscribed", nextRunAt: null, finishedAt: new Date() })
      .where(
        and(
          eq(sequenceEnrollments.workspaceId, args.workspaceId),
          eq(sequenceEnrollments.status, "active"),
          inArray(
            sequenceEnrollments.contactId,
            tx
              .select({ id: contacts.id })
              .from(contacts)
              .where(
                and(eq(contacts.workspaceId, args.workspaceId), inArray(sql`lower(trim(${contacts.email}))`, emails)),
              ),
          ),
        ),
      );
    return added.length;
  });
}

/** Lets an address be emailed again. Kept in the audit log, with the reason it was there. */
export async function removeOptOut(workspaceId: string, email: string, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .delete(suppressions)
      .where(and(eq(suppressions.workspaceId, workspaceId), eq(suppressions.email, normaliseEmail(email))))
      .returning();
    if (!row) return false;
    await audit(
      {
        workspaceId,
        actorId: userId,
        via: "web",
        action: "opt_out.remove",
        entityType: "opt_out",
        entityId: row.id,
        summary: `Allowed marketing email to ${row.email} again (was: ${OPT_OUT_REASONS[row.reason].toLowerCase()})`,
        before: row,
      },
      tx,
    );
    return true;
  });
}
