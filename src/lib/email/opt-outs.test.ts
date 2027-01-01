import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/transports/mailbox", () => ({
  getMailboxTransport: async () => ({ name: "mailbox", defaultFrom: { email: "us@zarco.test", name: null }, idempotent: false, send }),
}));

import { changeContact } from "@/lib/crm/contacts-save";
import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { stopForNewAddress } from "@/lib/marketing/sequences";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { keepPrivate } from "@/lib/email/private-mail";
import { sendForAssistant, whyNotTo } from "@/lib/mcp/sending";

import { recordEmailEvent } from "./events";
import { testMailbox } from "./mailbox.fixture";
import { noAnswer } from "./outcome";
import { carriedOverNote, carryOptOut, findSuppressed, suppress } from "./suppressions";

describe.skipIf(!testDatabase)("opting out, against a real database", () => {
  let ws: TestWorkspace;
  const why = async (email: string) => (await findSuppressed(ws.id, [email])).get(email);
  beforeEach(async () => {
    send.mockReset().mockResolvedValue({ ok: true });
    ws = await testWorkspace();
  });

  it("follows somebody to their new address, and says where it came from", async () => {
    await suppress({ workspaceId: ws.id, email: "Jo@old.test", reason: "unsubscribed" });
    await carryOptOut(ws.id, "jo@old.test", " Jo@New.test ");
    expect(await why("jo@new.test")).toBe("unsubscribed");
    expect(await carriedOverNote(ws.id, "jo@new.test")).toBe("Carried over from jo@old.test when their address was changed");
    // The old address stays opted out as well.
    expect(await why("jo@old.test")).toBe("unsubscribed");
  });

  it("follows them in the same save that stops what an assistant may not send", async () => {
    const jo = await one(db.insert(t.contacts).values({ workspaceId: ws.id, firstName: "Jo", email: "jo@old.test" }).returning());
    const sequence = await one(db.insert(t.sequences).values({ workspaceId: ws.id, name: "Three", status: "active", createdBy: ws.userId }).returning());
    await db.insert(t.sequenceEnrollments).values({ workspaceId: ws.id, sequenceId: sequence.id, contactId: jo.id, enrolledBy: ws.userId, nextRunAt: new Date() });
    await suppress({ workspaceId: ws.id, email: "jo@old.test", reason: "unsubscribed" });
    let stopped: string[] = [];
    const change = (email: string, fails = false) =>
      changeContact(ws.id, jo.id, { email }, {
        onNewAddress: async (tx) => {
          stopped = await stopForNewAddress(tx, ws.id, jo.id);
          if (fails) throw new Error("cut short");
        },
      });
    await expect(change("jo@never.test", true)).rejects.toThrow("cut short");
    expect(await why("jo@never.test")).toBeUndefined();
    expect(await change("Jo@new.test")).toBe(true);
    expect(stopped).toEqual(["Three"]);
    expect(await why("jo@new.test")).toBe("unsubscribed");
  });

  it("leaves a bounce behind, as that was about the address", async () => {
    await suppress({ workspaceId: ws.id, email: "jo@old.test", reason: "bounced" });
    await carryOptOut(ws.id, "jo@old.test", "jo@new.test");
    expect(await why("jo@new.test")).toBeUndefined();
  });

  it("does nothing when there was no address, there is none now, or it is the same", async () => {
    await suppress({ workspaceId: ws.id, email: "jo@old.test", reason: "manual" });
    for (const [from, to] of [[null, "jo@new.test"], ["jo@old.test", null], ["jo@old.test", "JO@old.test"]]) await carryOptOut(ws.id, from, to);
    expect(await db.select().from(t.suppressions).where(eq(t.suppressions.workspaceId, ws.id))).toHaveLength(1);
  });

  it("counts a second time, after somebody here had taken it off", async () => {
    const email = await one(
      db.insert(t.emailSends).values({ workspaceId: ws.id, kind: "campaign", toEmail: "jo@acme.test", subject: "News", bodyHtml: "", status: "sent", sentAt: new Date(), trackingToken: randomUUID() }).returning(),
    );
    const unsubscribe = () => recordEmailEvent(email, { type: "unsubscribed" } as Parameters<typeof recordEmailEvent>[1]);
    await unsubscribe();
    expect(await why("jo@acme.test")).toBe("unsubscribed");
    await db.delete(t.suppressions).where(and(eq(t.suppressions.workspaceId, ws.id), eq(t.suppressions.email, "jo@acme.test")));
    await unsubscribe();
    expect(await why("jo@acme.test")).toBe("unsubscribed");
  });

  describe("and an assistant", () => {
    const write = (to: string[]) =>
      sendForAssistant({ workspaceId: ws.id, userId: ws.userId }, { to, subject: "About {{company}}", body: "Hello {{first_name}}" });
    beforeEach(async () => void (await testMailbox(ws)));

    it.each([
      ["unsubscribed", "has opted out"],
      ["complained", "spam"],
      ["bounced", "bounced"],
      ["manual", "opted out by somebody here"],
    ] as const)("does not write to an address that is %s, and says why", async (reason, words) => {
      await suppress({ workspaceId: ws.id, email: "jo@acme.test", reason });
      expect(await whyNotTo(ws.id, "jo@acme.test")).toContain(words);
      const result = await write(["Jo@acme.test", "ann@acme.test"]);
      expect(result).toMatchObject({ sent: ["ann@acme.test"], failed: [{ to: "jo@acme.test", reason: expect.stringContaining("jo@acme.test") }] });
      expect(send).toHaveBeenCalledOnce();
    });

    it("sends what was written as it was written", async () => {
      await write(["ann@acme.test"]);
      expect(send.mock.calls[0][0]).toMatchObject({ subject: "About {{company}}", html: expect.stringContaining("Hello {{first_name}}") });
    });

    it("leaves a line in the history for each email, which goes quiet when the person is made private", async () => {
      await write(["ann@acme.test", "jo@private.test"]);
      const lines = async () =>
        (await db.select({ said: t.auditLog.summary }).from(t.auditLog).where(and(eq(t.auditLog.workspaceId, ws.id), eq(t.auditLog.action, "email.sent")))).map((l) => l.said);
      expect((await lines()).sort()).toEqual(["Emailed ann@acme.test: About {{company}}", "Emailed jo@private.test: About {{company}}"]);
      await keepPrivate({ workspaceId: ws.id, userId: ws.userId }, "jo@private.test");
      const after = await lines();
      expect(after).toHaveLength(2);
      expect(after.join()).not.toContain("jo@private.test");
    });

    it("is told when nobody knows whether it went, and not that it failed", async () => {
      send.mockResolvedValue({ ok: false, unsure: true, retryable: false, error: noAnswer("mailbox") });
      const result = await write(["ann@acme.test"]);
      expect(result).toMatchObject({ sent: [], failed: [], unconfirmed: [{ to: "ann@acme.test", reason: noAnswer("mailbox") }] });
      const row = await one(db.select().from(t.emailSends).where(eq(t.emailSends.workspaceId, ws.id)));
      expect(row).toMatchObject({ status: "sent", failureReason: noAnswer("mailbox") });
    });
  });
});
