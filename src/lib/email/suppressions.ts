import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";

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

export const CARRIED_OVER = "Carried over from";

/**
 * Keeps somebody opted out when their address is changed. Opt-outs are kept by
 * address, but it was the person who said no. A bounce is about the address
 * alone, so that one stays behind.
 */
export async function carryOptOut(
  workspaceId: string,
  from: string | null | undefined,
  to: string | null | undefined,
  tx: Pick<typeof db, "select" | "insert"> = db,
): Promise<void> {
  const [before, after] = [normaliseEmail(from ?? ""), normaliseEmail(to ?? "")];
  if (!before || !after || before === after) return;
  const [optOut] = await tx
    .select()
    .from(suppressions)
    .where(and(eq(suppressions.workspaceId, workspaceId), eq(suppressions.email, before), ne(suppressions.reason, "bounced")));
  if (!optOut) return;
  const detail = `${CARRIED_OVER} ${before} when their address was changed`;
  await suppress({ workspaceId, email: after, reason: optOut.reason, detail, userId: optOut.createdBy }, tx);
}

/** What was written down when an address was opted out, if it was carried over from an earlier one. */
export async function carriedOverNote(workspaceId: string, email: string): Promise<string | null> {
  const [row] = await db
    .select({ detail: suppressions.detail })
    .from(suppressions)
    .where(and(eq(suppressions.workspaceId, workspaceId), eq(suppressions.email, normaliseEmail(email))));
  return row?.detail?.startsWith(CARRIED_OVER) ? row.detail : null;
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

const SAID: Record<Reason, string> = {
  unsubscribed: "has opted out of our email",
  manual: "was opted out by somebody here",
  complained: "marked our email as spam",
  bounced: "cannot be reached: the last email to them bounced",
};

/** Why an address is left alone, to go after the address in a sentence. */
export const suppressedBecause = (reason: Reason): string => SAID[reason];

/** SQL for "this address may be marketed to", for use inside a contact query. */
export const notSuppressedSql = (workspaceId: string, emailColumn: unknown) =>
  sql`not exists (select 1 from ${suppressions} s where s.workspace_id = ${workspaceId}
    and s.email = lower(trim(${emailColumn})))`;
