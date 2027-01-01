import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Message = Record<string, unknown> & { id: string; internetMessageId: string; isDraft?: boolean };
const graph = vi.hoisted(() => ({ inbox: [] as unknown[], all: [] as unknown[], down: null as Error | null, unreadable: new Map<string, Error>(), read: [] as string[] }));
// A mailbox of its own. Everything but what Microsoft would say is real.
vi.mock("@/lib/microsoft/graph", async (original) => {
  const real = await original<typeof import("@/lib/microsoft/graph")>();
  class GraphClient {
    async get(path: string, { query = {} }: { query?: Record<string, string> } = {}) {
      if (graph.down) throw graph.down;
      if (path.endsWith("/messages/delta")) return { value: path.includes("/inbox/") ? graph.inbox : [], "@odata.deltaLink": "caught up" };
      if (path === "caught up") return { value: [], "@odata.deltaLink": path };
      const id = /^\/me\/messages\/(.+)$/.exec(path)?.[1];
      if (id) graph.read.push(id);
      if (id && graph.unreadable.has(id)) throw graph.unreadable.get(id);
      if (id) return (graph.inbox as Message[]).find((m) => m.id === id);
      const messageId = /^internetMessageId eq '(.+)'$/.exec(query.$filter ?? "")?.[1];
      if (messageId) return { value: (graph.all as Message[]).filter((m) => m.internetMessageId === messageId) };
      throw new Error(`the test does not know ${path}`);
    }
  }
  return { ...real, GraphClient };
});

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, whereSaid, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { GraphError } from "@/lib/microsoft/graph";

import { testMailbox } from "./mailbox.fixture";
import { noAnswer } from "./outcome";
import { readSyncState } from "./sync-state";
import { syncMailbox } from "./sync";

describe.skipIf(!testDatabase)("reading a mailbox, against a real database", () => {
  let ws: TestWorkspace;
  let mailboxId: string;
  const sync = () => syncMailbox(mailboxId, Date.now() + 20_000);
  const mailbox = () => one(db.select().from(t.mailboxes).where(eq(t.mailboxes.id, mailboxId)));
  const subjects = async () =>
    (await db.select({ subject: t.emailMessages.subject }).from(t.emailMessages).where(eq(t.emailMessages.mailboxId, mailboxId))).map((m) => m.subject).sort();
  const arrives = (subject: string, more: Record<string, unknown> = {}) => {
    const id = randomUUID();
    graph.inbox.push({
      id, conversationId: id, internetMessageId: `<${id}@acme.test>`, subject, bodyPreview: "Hello", body: { contentType: "text", content: "Hello" }, isRead: true,
      from: { emailAddress: { address: "jo@acme.test", name: "Jo" } }, toRecipients: [{ emailAddress: { address: "us@zarco.test", name: "" } }],
      receivedDateTime: new Date().toISOString(), sentDateTime: new Date().toISOString(), internetMessageHeaders: [], ...more,
    });
    return id;
  };

  beforeEach(async () => {
    Object.assign(graph, { inbox: [], all: [], down: null, unreadable: new Map(), read: [] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    ws = await testWorkspace();
    mailboxId = (await testMailbox(ws, { syncCalendar: false })).id;
    await db.insert(t.contacts).values({ workspaceId: ws.id, firstName: "Jo", email: "jo@acme.test" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("gets past a message that the database will not take", async () => {
    arrives("Before");
    arrives("Odd", { body: { contentType: "text", content: "a\u0000b" } });
    arrives("After");
    expect(await sync()).toMatchObject({ status: "ok", stored: 2 });
    expect(await subjects()).toEqual(["After", "Before"]);
  });

  it("brings in the rest of a batch while Microsoft cannot hand over one, and gives that one up after an hour", async () => {
    arrives("Before");
    graph.unreadable.set(arrives("Odd"), new GraphError(500, "fault", "Microsoft 365 is having trouble."));
    arrives("After");
    expect(await sync()).toMatchObject({ status: "failed", stored: 2, error: "Microsoft 365 is having trouble with one message." });
    expect(await subjects()).toEqual(["After", "Before"]);
    const state = readSyncState((await mailbox()).syncState);
    const [id] = Object.keys(state.unreadable);
    await db
      .update(t.mailboxes)
      .set({ syncState: { ...state, unreadable: { [id]: new Date(Date.now() - 61 * 60_000).toISOString() } } })
      .where(eq(t.mailboxes.id, mailboxId));
    arrives("Later");
    expect(await sync()).toMatchObject({ status: "ok", stored: 1 });
    expect(await mailbox()).toMatchObject({ lastError: null });
  });

  it("keeps nothing of what is marked private, nor of who wrote it", async () => {
    const isPrivate = { singleValueExtendedProperties: [{ id: "Integer 0x36", value: "2" }] };
    arrives("Between us", isPrivate);
    arrives("Also between us", { ...isPrivate, from: { emailAddress: { address: "new.person@elsewhere.test", name: "New" } } });
    arrives("Work", { from: { emailAddress: { address: "another@elsewhere.test", name: "Another" } } });
    expect(await sync()).toMatchObject({ status: "ok", stored: 0 });
    const suggested = await db.select().from(t.suggestedContacts).where(eq(t.suggestedContacts.workspaceId, ws.id));
    expect(suggested.map((s) => s.email)).toEqual(["another@elsewhere.test"]);
  });

  it("does not even open what has somebody on it whom the owner keeps private, and is not held up by it", async () => {
    await db.update(t.mailboxes).set({ privateAddresses: ["private.test"] }).where(eq(t.mailboxes.id, mailboxId));
    const address = (name: string) => ({ emailAddress: { address: `${name}@private.test`, name: "Sam Private" } });
    const kept: string[] = [
      arrives("Between ourselves", { from: address("sam") }),
      arrives("Between ourselves", { ccRecipients: [address("sam")] }),
      arrives("Between ourselves", { body: { contentType: "text", content: "a\u0000b" }, ccRecipients: [address("alex")] }),
    ];
    graph.unreadable.set(kept[0], new GraphError(500, "fault", "Microsoft 365 is having trouble."));
    arrives("Open to all");
    expect(await sync()).toMatchObject({ status: "ok", stored: 1 });
    expect(graph.read.filter((id) => kept.includes(id))).toEqual([]);
    expect(await whereSaid(ws.id, "sam@private.test")).toEqual([]);
    expect(await whereSaid(ws.id, "Sam Private")).toEqual([]);
    expect(await whereSaid(ws.id, "Between ourselves")).toEqual([]);
  });

  it("tells its owner once when it has failed for over an hour, whatever the reason", async () => {
    const told = () => db.select().from(t.notifications).where(and(eq(t.notifications.workspaceId, ws.id), eq(t.notifications.kind, "sync_problem")));
    graph.down = new GraphError(429, "slow", "Microsoft asked us to slow down.", new Date(Date.now() - 1000));
    await sync();
    expect(await told()).toHaveLength(0);
    const failingSince = new Date(Date.now() - 61 * 60_000).toISOString();
    await db.update(t.mailboxes).set({ syncState: { ...readSyncState((await mailbox()).syncState), failingSince } }).where(eq(t.mailboxes.id, mailboxId));
    for (const error of [graph.down, new GraphError(0, "timeout", "Microsoft did not answer."), new Error("something of ours")]) {
      graph.down = error;
      await sync();
    }
    expect(await told()).toMatchObject([{ userId: ws.userId }]);
  });

  it("finds out that an unconfirmed email went after all", async () => {
    const draft = { internetMessageId: "<doubtful@zarco.test>", isDraft: true };
    const send = await one(
      db
        .insert(t.emailSends)
        .values({
          workspaceId: ws.id, kind: "direct", toEmail: "jo@acme.test", subject: "Hello", bodyHtml: "", status: "sent", sentAt: new Date(),
          failureReason: noAnswer("mailbox"), mailboxId, internetMessageId: draft.internetMessageId, trackingToken: randomUUID(),
        })
        .returning(),
    );
    const reason = async () => (await one(db.select().from(t.emailSends).where(eq(t.emailSends.id, send.id)))).failureReason;
    graph.all = [draft];
    await sync();
    expect(await reason()).toBe(noAnswer("mailbox"));
    graph.all = [{ ...draft, isDraft: false }];
    const keep = (privateAddresses: string[]) => db.update(t.mailboxes).set({ privateAddresses }).where(eq(t.mailboxes.id, mailboxId));
    await keep(["acme.test"]);
    await sync();
    expect(await reason()).toBe(noAnswer("mailbox"));
    await keep([]);
    await sync();
    expect(await reason()).toBeNull();
  });

  it("shows our own words of an email we sent, and not the line under it", async () => {
    await db.insert(t.emailSends).values({
      workspaceId: ws.id, kind: "sequence", toEmail: "jo@acme.test", subject: "Hello", bodyHtml: "<p>How often do you test?</p>", status: "sent", sentAt: new Date(),
      mailboxId, internetMessageId: "<ours@zarco.test>", trackingToken: randomUUID(),
    });
    const box = await mailbox();
    arrives("Hello", {
      internetMessageId: "<ours@zarco.test>", from: { emailAddress: { address: box.email, name: "Us" } }, toRecipients: [{ emailAddress: { address: "jo@acme.test", name: "Jo" } }],
      bodyPreview: "How often do you test? Zarco Ltd Unsubscribe", body: { contentType: "html", content: "<p>How often do you test?</p><p>Zarco Ltd. Unsubscribe</p>" },
    });
    await sync();
    const message = await one(db.select().from(t.emailMessages).where(eq(t.emailMessages.mailboxId, mailboxId)));
    expect(message.snippet).toBe("How often do you test?");
  });
});
