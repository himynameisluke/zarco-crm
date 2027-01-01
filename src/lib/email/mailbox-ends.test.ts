import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";

import { setThreadArchived } from "./conversation";
import { endSequencesFrom } from "./let-go";
import { testMailbox } from "./mailbox.fixture";

describe.skipIf(!testDatabase)("whose mailbox it is, against a real database", () => {
  let ws: TestWorkspace;
  let mailbox: typeof t.mailboxes.$inferSelect;
  beforeEach(async () => {
    ws = await testWorkspace();
    mailbox = await testMailbox(ws);
  });

  it("ends the sequences that go from it, and through Resend for somebody who leaves", async () => {
    const mine = { workspaceId: ws.id };
    const sequence = await one(db.insert(t.sequences).values({ ...mine, name: "New prospect", status: "active" }).returning());
    const enrol = async (values: Partial<typeof t.sequenceEnrollments.$inferInsert>) => {
      const contact = await one(db.insert(t.contacts).values({ ...mine, firstName: "Jo" }).returning());
      return one(
        db
          .insert(t.sequenceEnrollments)
          .values({ ...mine, sequenceId: sequence.id, contactId: contact.id, nextRunAt: new Date(), ...values })
          .returning(),
      );
    };
    const fromMailbox = await enrol({ mailboxId: mailbox.id, enrolledBy: ws.userId });
    const throughResend = await enrol({ mailboxId: null, enrolledBy: ws.userId });
    const ofColleague = await enrol({ mailboxId: null, enrolledBy: ws.colleagueId });
    const answered = await enrol({ mailboxId: mailbox.id, enrolledBy: ws.userId, status: "replied", stoppedReason: "replied", nextRunAt: null });
    const waiting = await one(
      db.insert(t.emailSends).values({ ...mine, kind: "sequence", enrollmentId: fromMailbox.id, sequenceStep: 0, toEmail: "jo@acme.test", subject: "", bodyHtml: "", trackingToken: randomUUID() }).returning(),
    );
    const now = async (e: { id: string }) => {
      const row = await one(db.select().from(t.sequenceEnrollments).where(eq(t.sequenceEnrollments.id, e.id)));
      return [row.status, row.stoppedReason];
    };

    await endSequencesFrom(db, { ...mine, mailboxIds: [mailbox.id] }, "The mailbox was disconnected");
    expect(await now(fromMailbox)).toEqual(["stopped", "The mailbox was disconnected"]);
    expect(await now(throughResend)).toEqual(["active", null]);
    expect(await now(answered)).toEqual(["replied", "replied"]);
    expect(await one(db.select().from(t.emailSends).where(eq(t.emailSends.id, waiting.id)))).toMatchObject({
      status: "failed", failureReason: "Not sent: The mailbox was disconnected",
    });

    await endSequencesFrom(db, { ...mine, mailboxIds: [], userId: ws.userId }, "Jo left the team");
    expect(await now(throughResend)).toEqual(["stopped", "Jo left the team"]);
    expect(await now(ofColleague)).toEqual(["active", null]);
  });

  it("lets nobody else archive its conversations", async () => {
    const thread = await one(
      db.insert(t.emailThreads).values({ workspaceId: ws.id, mailboxId: mailbox.id, providerThreadId: randomUUID(), subject: "Hello", lastMessageAt: new Date(), lastDirection: "in" }).returning(),
    );
    const isArchived = async () => (await one(db.select().from(t.emailThreads).where(eq(t.emailThreads.id, thread.id)))).archivedAt !== null;
    expect(await setThreadArchived({ workspaceId: ws.id, userId: ws.colleagueId }, thread.id, true)).toBe("not yours");
    expect(await isArchived()).toBe(false);
    expect(await setThreadArchived({ workspaceId: ws.id, userId: ws.userId }, thread.id, true)).toBe("done");
    expect(await isArchived()).toBe(true);
    expect(await setThreadArchived({ workspaceId: ws.id, userId: ws.colleagueId }, thread.id, false)).toBe("not yours");
    const elsewhere = await testWorkspace();
    expect(await setThreadArchived({ workspaceId: elsewhere.id, userId: ws.userId }, thread.id, false)).toBe("gone");
  });
});
