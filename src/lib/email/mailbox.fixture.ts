import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, type TestWorkspace } from "@/lib/db/workspace.fixture";

/** A connected mailbox of the first person in a test workspace. Its tokens open nothing. */
export const testMailbox = (ws: TestWorkspace, values: Partial<typeof t.mailboxes.$inferInsert> = {}) =>
  one(
    db
      .insert(t.mailboxes)
      .values({
        workspaceId: ws.id, userId: ws.userId, email: `${ws.userId}@zarco.test`, tokensEnc: "none", tokenExpiresAt: new Date(), lastSyncedAt: new Date(),
        ...values,
      })
      .returning(),
  );
