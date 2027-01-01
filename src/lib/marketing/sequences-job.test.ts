import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// A mailbox that answers the questions we ask Graph. Everything else is real.
const graph = vi.hoisted(() => ({
  messages: [] as Record<string, unknown>[],
  down: null as Error | null,
  asked: [] as string[],
  resendWorks: false,
  send: vi.fn(),
}));
vi.mock("@/lib/microsoft/graph", async (original) => {
  const real = await original<typeof import("@/lib/microsoft/graph")>();
  type Message = Record<string, string> & { from: { emailAddress: { address: string } } };
  class GraphClient {
    async get(path: string, { query = {} }: { query?: Record<string, string> } = {}) {
      graph.asked.push(`${path} ${query.$filter ?? ""}`);
      if (graph.down) throw graph.down;
      const all = graph.messages as Message[];
      const folder = /^\/me\/mailFolders\/(\w+)$/.exec(path);
      if (folder) return { id: folder[1] };
      const id = /^\/me\/messages\/(.+)$/.exec(path);
      if (id) return all.find((m) => m.id === decodeURIComponent(id[1]));
      const filter = query.$filter ?? "";
      const conversation = /^conversationId eq '(.+)'$/.exec(filter);
      const message = /^internetMessageId eq '(.+)'$/.exec(filter);
      const sender = /^receivedDateTime ge (\S+) and from\/emailAddress\/address eq '(.+)'$/.exec(filter);
      if (!conversation && !message && !sender) throw new Error(`the test does not know ${path} ${filter}`);
      return {
        value: all.filter((m) =>
          conversation ? m.conversationId === conversation[1]
            : message ? m.internetMessageId === message[1]
              : m.receivedDateTime >= sender![1] && m.from.emailAddress.address === sender![2],
        ),
      };
    }
  }
  return { ...real, GraphClient };
});
vi.mock("@/lib/email/transports/mailbox", async (original) => ({
  ...(await original<typeof import("@/lib/email/transports/mailbox")>()),
  getMailboxTransport: async () => ({ name: "mailbox", defaultFrom: { email: "us@zarco.test", name: null }, idempotent: false, send: graph.send }),
}));
vi.mock("@/lib/email/transports/resend", async (original) => {
  const real = await original<typeof import("@/lib/email/transports/resend")>();
  return {
    ...real,
    getResendTransport: async (workspaceId: string) =>
      graph.resendWorks
        ? { name: "resend", defaultFrom: { email: "news@zarco.test", name: null }, idempotent: true, send: graph.send }
        : real.getResendTransport(workspaceId),
  };
});
vi.mock("./pacing", async (original) => ({ ...(await original<typeof import("./pacing")>()), MAILBOX_GAP_MS: 0, mailboxWait: async () => 0 }));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, whereSaid, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { testMailbox } from "@/lib/email/mailbox.fixture";
import { noAnswer } from "@/lib/email/outcome";
import { confirmSent } from "@/lib/email/unconfirmed";
import { GraphError } from "@/lib/microsoft/graph";

import { answerUnsure, resumeEnrollment, stopForNewAddress } from "./sequences";
import { sequencesJob } from "./sequences-job";

describe.skipIf(!testDatabase)("the next step of a sequence, against a real database", () => {
  let ws: TestWorkspace;
  let mailbox: typeof t.mailboxes.$inferSelect;
  let sequence: typeof t.sequences.$inferSelect;
  const noon = new Date("2027-01-05T12:00:00Z"); // a Tuesday
  const before = (minutes: number) => new Date(noon.getTime() - minutes * 60_000);
  const run = () => sequencesJob.run({ deadline: Date.now() + 30_000 } as Parameters<typeof sequencesJob.run>[0]);

  /** Somebody who got step 1 an hour ago and is due step 2 now. */
  async function halfway({ conversation = `conv-${randomUUID()}` as string | null, mailboxId = mailbox.id as string | null } = {}) {
    const address = `${randomUUID().slice(0, 8)}@client.test`;
    const contact = await one(db.insert(t.contacts).values({ workspaceId: ws.id, firstName: "Jo", email: address }).returning());
    const thread =
      conversation && mailboxId
        ? await one(
            db
              .insert(t.emailThreads)
              .values({ workspaceId: ws.id, mailboxId, providerThreadId: conversation, subject: "Hello", contactId: contact.id, lastMessageAt: before(60), lastDirection: "out" })
              .returning(),
          )
        : null;
    const enrolment = await one(
      db
        .insert(t.sequenceEnrollments)
        .values({ workspaceId: ws.id, sequenceId: sequence.id, contactId: contact.id, mailboxId, enrolledBy: ws.userId, nextStep: 1, nextRunAt: before(5) })
        .returning(),
    );
    const first = `<${randomUUID()}@zarco.test>`;
    await db.insert(t.emailSends).values({
      workspaceId: ws.id, kind: "sequence", enrollmentId: enrolment.id, sequenceStep: 0, contactId: contact.id, toEmail: address, subject: "Hello", bodyHtml: "<p>One</p>",
      status: "sent", sentAt: before(60), mailboxId, internetMessageId: first, threadId: thread?.id, trackingToken: randomUUID(),
    });
    return { enrolment, contact, address, conversation, first };
  }
  const arrives = (from: string, more: Record<string, unknown>) => {
    const id = randomUUID();
    graph.messages.push({
      id, conversationId: `conv-${id}`, internetMessageId: `<${id}@client.test>`, subject: "Re: Hello", bodyPreview: "No thank you", body: { contentType: "text", content: "No thank you" },
      from: { emailAddress: { address: from, name: "" } }, toRecipients: [{ emailAddress: { address: "us@zarco.test", name: "" } }],
      receivedDateTime: before(30).toISOString(), sentDateTime: before(30).toISOString(), parentFolderId: "archive", internetMessageHeaders: [], ...more,
    });
  };
  const now = async (e: { id: string }) => one(db.select().from(t.sequenceEnrollments).where(eq(t.sequenceEnrollments.id, e.id)));
  const kept = (contactId: string) =>
    db.select({ text: t.emailMessages.bodyText }).from(t.emailMessages).innerJoin(t.emailThreads, eq(t.emailThreads.id, t.emailMessages.threadId)).where(eq(t.emailThreads.contactId, contactId));

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: noon });
    graph.messages = [];
    graph.down = null;
    graph.asked = [];
    graph.resendWorks = false;
    graph.send.mockReset().mockResolvedValue({ ok: true });
    ws = await testWorkspace();
    mailbox = await testMailbox(ws, { lastSyncedAt: before(5) });
    sequence = await one(db.insert(t.sequences).values({ workspaceId: ws.id, name: "Three", status: "active", createdBy: ws.userId }).returning());
    await db.insert(t.sequenceSteps).values(
      ["Hello", "Hello", "Bye"].map((subject, position) => ({ workspaceId: ws.id, sequenceId: sequence.id, position, kind: "email" as const, delayDays: 2, subject, bodyHtml: `<p>Step ${position + 1}</p>` })),
    );
  });
  afterEach(async () => {
    vi.useRealTimers();
    // The job looks at every workspace, so the next test would come across these people.
    await db.update(t.sequences).set({ status: "paused" }).where(eq(t.sequences.id, sequence.id));
  });

  it("goes when nobody has answered", async () => {
    const { enrolment } = await halfway();
    await run();
    expect(graph.send).toHaveBeenCalledOnce();
    expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
  });

  it("stops for an answer that a rule has filed, and brings it in", async () => {
    const { enrolment, conversation, address, contact } = await halfway();
    arrives(address, { conversationId: conversation });
    await run();
    expect(graph.send).not.toHaveBeenCalled();
    expect(await now(enrolment)).toMatchObject({ status: "replied", stoppedReason: "replied" });
    expect(await kept(contact.id)).toHaveLength(1);
  });

  it("stops for an answer from another address in the same conversation", async () => {
    const { enrolment, conversation } = await halfway();
    arrives("their.colleague@client.test", { conversationId: conversation });
    await run();
    expect(await now(enrolment)).toMatchObject({ status: "replied" });
  });

  it("stops for a new email from them that answers nothing", async () => {
    const { enrolment, address } = await halfway();
    arrives(address, { subject: "Your emails" });
    await run();
    expect(graph.send).not.toHaveBeenCalled();
    expect(await now(enrolment)).toMatchObject({ status: "replied" });
  });

  it("stops for an answer in a conversation that was taken out of the CRM", async () => {
    const { enrolment, address, first } = await halfway({ conversation: null });
    const conversationId = "the-removed-one";
    graph.messages.push({ id: "sent", conversationId, internetMessageId: first, from: { emailAddress: { address: mailbox.email } }, receivedDateTime: before(60).toISOString() });
    arrives("somebody.else@client.test", { conversationId });
    await run();
    expect(address).not.toBe("");
    expect(await now(enrolment)).toMatchObject({ status: "replied" });
  });

  it("does not take an automatic reply, a newsletter, one of us or an old email for an answer", async () => {
    const { enrolment, conversation, address } = await halfway();
    arrives(address, { conversationId: conversation, subject: "Automatic reply: Hello" });
    arrives(address, { subject: "Our winter news", internetMessageHeaders: [{ name: "List-Unsubscribe", value: "<https://client.test/u>" }] });
    arrives(mailbox.email, { conversationId: conversation });
    arrives(address, { receivedDateTime: before(600).toISOString(), sentDateTime: before(600).toISOString() });
    await run();
    expect(graph.send).toHaveBeenCalledOnce();
    expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
  });

  it("stores nothing of an answer that is marked private, or was thrown away", async () => {
    const one = await halfway();
    arrives(one.address, { conversationId: one.conversation, singleValueExtendedProperties: [{ id: "Integer 0x36", value: "2" }] });
    const two = await halfway();
    arrives(two.address, { conversationId: two.conversation, parentFolderId: "deleteditems" });
    await run();
    for (const { enrolment, contact } of [one, two]) {
      expect(await now(enrolment)).toMatchObject({ status: "replied" });
      expect(await kept(contact.id)).toHaveLength(0);
    }
  });

  describe("and the addresses that the mailbox's owner keeps private", () => {
    const keep = (privateAddresses: string[]) => db.update(t.mailboxes).set({ privateAddresses }).where(eq(t.mailboxes.id, mailbox.id));
    const noAnswerRecorded = async (enrolment: { id: string }) => {
      const [send] = await db.select().from(t.emailSends).where(eq(t.emailSends.enrollmentId, enrolment.id));
      expect(send.repliedAt).toBeNull();
      expect(await db.select().from(t.emailEvents).where(eq(t.emailEvents.sendId, send.id))).toEqual([]);
    };

    it("does not look for an answer from one of them, and stops without saying why", async () => {
      const { enrolment, address, conversation } = await halfway();
      arrives(address, { conversationId: conversation });
      await keep([address]);
      await run();
      expect(graph.asked).toEqual([]);
      expect(graph.send).not.toHaveBeenCalled();
      expect(await now(enrolment)).toMatchObject({ status: "stopped", stoppedReason: "stopped" });
      await noAnswerRecorded(enrolment);
    });

    it.each([
      ["copied to one", (address: string) => ({ from: address, ccRecipients: [{ emailAddress: { address: "jo@private.test", name: "Jo Private" } }] })],
      ["from one in the same conversation", () => ({ from: "jo@private.test" })],
    ])("stops for an answer %s, and keeps nothing of it", async (_, answer) => {
      const { enrolment, contact, address, conversation } = await halfway();
      const { from, ...more } = answer(address);
      arrives(from, { conversationId: conversation, subject: "Between ourselves", ...more });
      await keep(["private.test"]);
      await run();
      expect(graph.send).not.toHaveBeenCalled();
      expect(await now(enrolment)).toMatchObject({ status: "stopped", stoppedReason: "stopped" });
      await noAnswerRecorded(enrolment);
      expect(await kept(contact.id)).toHaveLength(0);
      expect(await whereSaid(ws.id, "jo@private.test")).toEqual([]);
      expect(await whereSaid(ws.id, "Between ourselves")).toEqual([]);
    });
  });

  it("goes to their new address if it changes while the email waits for another try", async () => {
    const { enrolment, contact } = await halfway();
    graph.send.mockResolvedValueOnce({ ok: false, error: "Microsoft 365 is busy.", retryable: true });
    await run();
    expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 1 });
    const moved = `${randomUUID().slice(0, 8)}@new.test`;
    await db.update(t.contacts).set({ email: moved }).where(eq(t.contacts.id, contact.id));
    await db.update(t.sequenceEnrollments).set({ nextRunAt: before(1) }).where(eq(t.sequenceEnrollments.id, enrolment.id));
    await run();
    expect(graph.send).toHaveBeenCalledTimes(2);
    expect(graph.send.mock.lastCall![0].to).toMatchObject([{ email: moved }]);
    expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
  });

  it("puts it off when the mailbox cannot be searched", async () => {
    const { enrolment } = await halfway();
    graph.down = new GraphError(503, "fault", "Microsoft 365 is having trouble.");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    expect(graph.send).not.toHaveBeenCalled();
    const after = await now(enrolment);
    expect(after).toMatchObject({ status: "active", nextStep: 1 });
    expect(after.nextRunAt!.getTime()).toBeGreaterThan(noon.getTime());
  });

  it.each([
    ["is paused", { status: "paused" as const }],
    ["has an error", { lastError: "Microsoft 365 is having trouble." }],
    ["was read too long ago", { lastSyncedAt: before(31) }],
  ])("waits while the mailbox %s", async (_, state) => {
    const { enrolment } = await halfway();
    await db.update(t.mailboxes).set(state).where(eq(t.mailboxes.id, mailbox.id));
    await run();
    expect(graph.send).not.toHaveBeenCalled();
    expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 1, nextRunAt: enrolment.nextRunAt });
  });

  it("goes on with a mailbox when Resend cannot be used", async () => {
    const stuck = await halfway({ mailboxId: null });
    await db.update(t.sequenceEnrollments).set({ nextRunAt: before(600) }).where(eq(t.sequenceEnrollments.id, stuck.enrolment.id));
    await db.insert(t.integrations).values({ workspaceId: ws.id, provider: "resend", secretEnc: "not one of ours", config: {} });
    const { enrolment } = await halfway();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    expect(await now(enrolment)).toMatchObject({ nextStep: 2 });
    expect(await now(stuck.enrolment)).toMatchObject({ status: "active", nextStep: 1 });
    const problem = async () => (await one(db.select().from(t.integrations).where(eq(t.integrations.workspaceId, ws.id)))).lastError;
    expect(await problem()).toBe("The saved key cannot be read. Enter it again.");

    // And once an email goes through again, there is no more to say about it.
    graph.resendWorks = true;
    await run();
    expect(await now(stuck.enrolment)).toMatchObject({ nextStep: 2 });
    expect(await problem()).toBeNull();
  });

  describe("when Microsoft does not say whether it went", () => {
    const doubtful = async () => {
      const { enrolment } = await halfway();
      graph.send.mockResolvedValue({ ok: false, unsure: true, retryable: false, error: noAnswer("mailbox"), internetMessageId: `<${randomUUID()}@zarco.test>` });
      await run();
      const send = await one(db.select().from(t.emailSends).where(and(eq(t.emailSends.enrollmentId, enrolment.id), eq(t.emailSends.sequenceStep, 1))));
      return { enrolment, send };
    };

    it("does not send it again, and asks the person who started it to look", async () => {
      const { enrolment, send } = await doubtful();
      expect(send).toMatchObject({ status: "sent", failureReason: noAnswer("mailbox") });
      expect(await now(enrolment)).toMatchObject({ status: "stopped", stoppedReason: "unsure" });
      await run();
      expect(graph.send).toHaveBeenCalledOnce();
      const told = await db.select().from(t.notifications).where(eq(t.notifications.workspaceId, ws.id));
      expect(told.map((n) => n.title)).toEqual(["Look whether an email in a sequence went"]);
    });

    it("goes on with the next step once it turns out that it did", async () => {
      const { enrolment, send } = await doubtful();
      await db.transaction((tx) => confirmSent(tx, send.id));
      await run();
      expect(graph.send).toHaveBeenCalledOnce();
      expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
    });

    it("does not go on by itself to an address that an assistant changed meanwhile", async () => {
      const { enrolment, send } = await doubtful();
      expect(await db.transaction((tx) => stopForNewAddress(tx, ws.id, enrolment.contactId))).toEqual(["Three"]);
      await db.transaction((tx) => confirmSent(tx, send.id));
      expect(await now(enrolment)).toMatchObject({ status: "stopped", stoppedReason: "new_address" });
      expect(await resumeEnrollment(ws.id, enrolment.id)).toBe(true);
      await run();
      expect(graph.send).toHaveBeenCalledOnce();
      expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
    });

    it("sends it again only when somebody says that it did not", async () => {
      const { enrolment } = await doubtful();
      graph.send.mockResolvedValue({ ok: true });
      expect(await answerUnsure(randomUUID(), enrolment.id, false)).toBe(false);
      expect(await answerUnsure(ws.id, enrolment.id, false)).toBe(true);
      expect(await answerUnsure(ws.id, enrolment.id, false)).toBe(false);
      await run();
      expect(graph.send).toHaveBeenCalledTimes(2);
      expect(await now(enrolment)).toMatchObject({ status: "active", nextStep: 2 });
    });
  });
});
