import "server-only";
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { mailboxes } from "@/lib/db/schema";

// Reading what the owner of a mailbox keeps private. Everything that stores,
// counts or sends email or meetings for a mailbox asks here first, each time:
// the list can have changed since the run began.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function privateList(mailboxId: string): Promise<string[]> {
  const [box] = await db.select({ list: mailboxes.privateAddresses }).from(mailboxes).where(eq(mailboxes.id, mailboxId));
  return box?.list ?? [];
}

/**
 * The same, and nobody can add to it until the transaction is over. Take it
 * before writing, so that an address added meanwhile finds what was written.
 */
export async function holdPrivateList(mailboxId: string, tx: Tx): Promise<string[]> {
  const [box] = await tx
    .select({ list: mailboxes.privateAddresses })
    .from(mailboxes)
    .where(eq(mailboxes.id, mailboxId))
    .for("share");
  return box?.list ?? [];
}

/** What to say to somebody who writes from the CRM to an address they keep private. */
export const keptPrivate = (email: string) =>
  `You keep ${email} private, so you cannot write to them from the CRM. Use Outlook, or take them off the list in Settings, Connections.`;
