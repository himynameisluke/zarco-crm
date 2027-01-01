import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities, invoices, licenceAccounts, organizations } from "@/lib/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Account = Pick<typeof licenceAccounts.$inferSelect, "id" | "workspaceId" | "name" | "status">;

/**
 * Everything that follows from an account belonging to a company, once
 * `organizationId` has been written on the account. Shared by the sync and by
 * the "Link to a company" button.
 */
export async function afterLink(tx: Tx, account: Account, organizationId: string, userId: string | null) {
  await tx
    .update(invoices)
    .set({ organizationId })
    .where(and(eq(invoices.workspaceId, account.workspaceId), eq(invoices.licenceAccountId, account.id)));
  await tx
    .insert(activities)
    .values({
      workspaceId: account.workspaceId,
      type: "note",
      source: userId ? "manual" : "system",
      subjectType: "organization",
      subjectId: organizationId,
      subject: `Linked to ${account.name} in the licensing portal`,
      metadata: { licenceAccountId: account.id },
      createdBy: userId,
      externalId: `licence-linked:${account.id}:${organizationId}`,
    })
    .onConflictDoNothing();
  await markAsCustomer(tx, account, organizationId);
}

/**
 * Somebody with a licence is a customer. Not while they are only trying it, and
 * a partner stays a partner.
 */
export async function markAsCustomer(tx: Tx, account: Pick<Account, "workspaceId" | "status">, organizationId: string) {
  if (account.status !== "active" && account.status !== "suspended") return;
  await tx
    .update(organizations)
    .set({ kind: "customer", updatedAt: sql`now()` })
    .where(
      and(
        eq(organizations.workspaceId, account.workspaceId),
        eq(organizations.id, organizationId),
        inArray(organizations.kind, ["prospect", "former", "other"]),
      ),
    );
}
