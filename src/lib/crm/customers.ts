import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import type { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";

/**
 * Somebody who buys is a customer from then on: call this when a deal is won, a
 * contract starts or a licence goes live. A partner or a supplier stays one,
 * and nothing here turns a customer back, which is for a person to decide.
 */
export async function becomeCustomer(
  tx: Pick<typeof db, "update">,
  workspaceId: string,
  { organizationId, contactId }: { organizationId?: string | null; contactId?: string | null },
): Promise<void> {
  if (organizationId) {
    await tx
      .update(organizations)
      .set({ kind: "customer", updatedAt: sql`now()` })
      .where(
        and(
          eq(organizations.workspaceId, workspaceId),
          eq(organizations.id, organizationId),
          inArray(organizations.kind, ["prospect", "former", "other"]),
        ),
      );
  }
  if (contactId) {
    await tx
      .update(contacts)
      .set({ lifecycleStage: "customer", updatedAt: sql`now()` })
      .where(
        and(
          eq(contacts.workspaceId, workspaceId),
          eq(contacts.id, contactId),
          inArray(contacts.lifecycleStage, ["lead", "qualified", "opportunity", "former"]),
        ),
      );
  }
}
