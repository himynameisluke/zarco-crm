import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { testMailbox } from "@/lib/email/mailbox.fixture";
import { noAnswer } from "@/lib/email/outcome";

import { countMissingFields } from "./audience";
import { campaignCounts, campaignRecipients, countRetryable, getOwnMailbox, lastProblem, previewTextFor } from "./campaigns";
import { sendersInUse } from "./sequences";

describe.skipIf(!testDatabase)("campaigns and sequences, against a real database", () => {
  let ws: TestWorkspace;
  const mine = () => ({ workspaceId: ws.id });
  const contact = (values: Partial<typeof t.contacts.$inferInsert>) =>
    one(db.insert(t.contacts).values({ ...mine(), email: `${randomUUID()}@acme.test`, ...values }).returning());
  const campaign = (values: Partial<typeof t.emailCampaigns.$inferInsert> = {}) =>
    one(db.insert(t.emailCampaigns).values({ ...mine(), name: "Spring", subject: "News", bodyHtml: "<p>x</p>", fromEmail: "us@zarco.test", status: "sent", ...values }).returning());
  const sent = (campaignId: string, contactId: string | null, values: Partial<typeof t.emailSends.$inferInsert> = {}) =>
    one(
      db
        .insert(t.emailSends)
        .values({
          ...mine(), campaignId, contactId, kind: "campaign", toEmail: `${randomUUID()}@acme.test`, subject: "News", bodyHtml: "", trackingToken: randomUUID(),
          status: "sent", sentAt: new Date(), claimedAt: new Date(), ...values,
        })
        .returning(),
    );
  beforeEach(async () => void (ws = await testWorkspace()));

  it("fills in the preview text for each person", async () => {
    const acme = await one(db.insert(t.organizations).values({ ...mine(), name: "Acme" }).returning());
    const spring = await campaign({ previewText: "Hi {{first_name|there}}, {{company|your team}} can save" });
    const [jo, nobody] = [await contact({ firstName: "Jo", organizationId: acme.id }), await contact({})];
    expect(await previewTextFor(spring, null, (await sent(spring.id, jo.id)).id)).toBe("Hi Jo, Acme can save");
    expect(await previewTextFor(spring, null, (await sent(spring.id, nobody.id)).id)).toBe("Hi there, your team can save");
  });

  it("counts what nobody could vouch for as sent, apart, and never to be tried again", async () => {
    const spring = await campaign();
    await sent(spring.id, (await contact({})).id);
    await sent(spring.id, (await contact({})).id, { failureReason: noAnswer("mailbox") });
    await sent(spring.id, (await contact({})).id, { status: "failed", sentAt: null, failureReason: "Resend is having trouble." });
    expect((await campaignCounts([spring.id])).get(spring.id)).toMatchObject({ total: 3, sent: 2, unconfirmed: 1, notSent: 1 });
    expect(await countRetryable(spring.id)).toBe(1);
    expect(await lastProblem(spring.id)).not.toBeNull();
    expect((await campaignRecipients(spring.id, { filter: "not_confirmed", query: "", limit: 10, offset: 0 })).rows).toHaveLength(1);
  });

  it("sends from a paused mailbox, and not from one that has to be connected again", async () => {
    const box = await testMailbox(ws, { status: "paused" });
    expect(await getOwnMailbox(ws.id, ws.userId)).toMatchObject({ id: box.id, status: "paused" });
    await db.update(t.mailboxes).set({ status: "needs_reconnect" }).where(eq(t.mailboxes.id, box.id));
    expect(await getOwnMailbox(ws.id, ws.userId)).toBeNull();
  });

  it("counts the gaps for the people who were chosen, and for nobody else", async () => {
    const [jo, ann] = [await contact({ firstName: "Jo" }), await contact({ firstName: "Ann", title: "Buyer" })];
    await contact({});
    expect(await countMissingFields(ws.id, { contactIds: [jo.id, ann.id] }, ["first_name", "title", "company"])).toEqual({ first_name: 0, title: 1, company: 2 });
    const elsewhere = await testWorkspace();
    expect(await countMissingFields(elsewhere.id, { contactIds: [jo.id] }, ["title"])).toEqual({ title: 0 });
  });

  it("says what the people in a sequence are waiting for", async () => {
    const box = await testMailbox(ws);
    const sequence = await one(db.insert(t.sequences).values({ ...mine(), name: "New prospect" }).returning());
    for (const mailboxId of [box.id, box.id, null]) {
      await db.insert(t.sequenceEnrollments).values({ ...mine(), sequenceId: sequence.id, contactId: (await contact({})).id, mailboxId, enrolledBy: ws.userId, nextRunAt: new Date() });
    }
    await db.insert(t.sequenceEnrollments).values({ ...mine(), sequenceId: sequence.id, contactId: (await contact({})).id, mailboxId: null, status: "replied" });
    const senders = await sendersInUse(sequence.id);
    expect(senders.map((s) => [s.mailbox?.email ?? null, s.people])).toEqual(expect.arrayContaining([[box.email, 2], [null, 1]]));
    expect(senders).toHaveLength(2);
  });
});
