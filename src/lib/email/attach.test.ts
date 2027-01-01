import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { listThreads, threadsOf } from "./inbox";
import { attachContacts } from "./threads";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

const MAY = new Date("2026-05-01T09:00:00Z");
const JUNE = new Date("2026-06-01T09:00:00Z");

let workspaceId: string;
let userId: string;
let mailboxId: string;
let acme: string;

const person = async (values: Partial<typeof t.contacts.$inferInsert>) =>
  (await db.insert(t.contacts).values({ workspaceId, ...values }).returning())[0].id;
const contact = async (id: string) => (await db.select().from(t.contacts).where(eq(t.contacts.id, id)))[0];
const thread = async (id: string) => (await db.select().from(t.emailThreads).where(eq(t.emailThreads.id, id)))[0];
const threadsAbout = async (id: string) =>
  (await threadsOf(workspaceId, { type: "contact", id }, 20)).threads.map((row) => row.subject);

/** A conversation of one message, logged on the company as the sync does for people it does not know. */
async function mail(subject: string, from: string, to: string[], at: Date, more: { cc?: string[]; body?: string; contactId?: string } = {}) {
  const key = randomUUID();
  const list = (emails: string[] = []) => emails.map((email) => ({ email, name: null }));
  const [{ id }] = await db
    .insert(t.emailThreads)
    .values({
      workspaceId, mailboxId, providerThreadId: key, subject, messageCount: 1, lastMessageAt: at, lastDirection: "in",
      organizationId: acme, contactId: more.contactId,
    })
    .returning();
  await db.insert(t.emailMessages).values({
    workspaceId, mailboxId, threadId: id, providerMessageId: key, internetMessageId: `<${key}>`, direction: "in", fromEmail: from,
    toRecipients: list(to), ccRecipients: list(more.cc), subject, bodyText: more.body ?? "Hello", sentAt: at,
  });
  const [line] = await db
    .insert(t.activities)
    .values({
      workspaceId, type: "email", source: "email_sync", subjectType: "organization", subjectId: acme, subject, occurredAt: at,
      externalId: `mail:<${key}>`,
    })
    .returning();
  return { id, line: line.id };
}

describe.skipIf(!url)("earlier mail", () => {
  beforeEach(async () => {
    userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    [{ id: workspaceId }] = await db.insert(t.workspaces).values({ name: "Mail test", slug: `mail-${userId}`, ownerId: userId }).returning();
    [{ id: mailboxId }] = await db.insert(t.mailboxes).values({ workspaceId, userId, email: "us@zarco.test", tokensEnc: "", tokenExpiresAt: MAY }).returning();
    [{ id: acme }] = await db.insert(t.organizations).values({ workspaceId, name: "Acme" }).returning();
  });

  // One contact is looked up by address, and a whole import by reading every message once. Both have to give the same.
  it.each([["one", 0], ["many", 15]])("goes to the contact whose address it is, for %s at a time", async (_, others) => {
    const theirs = await mail("From Ann", "ann@acme.test", ["us@zarco.test"], MAY);
    const copied = await mail("Copied to Ann", "bob@acme.test", ["us@zarco.test"], JUNE, { cc: ["ann@acme.test"] });
    const other = await mail("From Joann", "joann@acme.test", ["us@zarco.test"], JUNE);
    const ann = await person({ firstName: "Ann", email: "Ann@Acme.test" });
    const rest = await Promise.all(Array.from({ length: others }, (_, i) => person({ firstName: `P${i}`, email: `p${i}@else.test` })));
    await attachContacts(workspaceId, [...rest, ann]);
    expect((await thread(theirs.id)).contactId).toBe(ann);
    expect((await thread(copied.id)).contactId).toBe(ann);
    expect((await thread(other.id)).contactId).toBeNull();
    expect(await contact(ann)).toMatchObject({ lastContactedAt: JUNE, lastReplyAt: MAY });
    const [line] = await db.select().from(t.activities).where(eq(t.activities.id, theirs.line));
    expect(line).toMatchObject({ subjectType: "contact", subjectId: ann });
    for (const id of rest) expect((await contact(id)).lastContactedAt).toBeNull();
  });

  it("leaves a conversation with whoever has it, and gives a new one to who wrote it", async () => {
    const bob = await person({ firstName: "Bob", email: "bob@acme.test" });
    const his = await mail("Bob's", "bob@acme.test", ["us@zarco.test"], MAY, { cc: ["ann@acme.test"], contactId: bob });
    const both = await mail("Both", "ann@acme.test", ["us@zarco.test"], JUNE, { cc: ["cat@acme.test"] });
    const cat = await person({ firstName: "Cat", email: "cat@acme.test" });
    const ann = await person({ firstName: "Ann", email: "ann@acme.test" });
    await attachContacts(workspaceId, [cat, ann]);
    expect((await thread(his.id)).contactId).toBe(bob);
    expect((await thread(both.id)).contactId).toBe(ann);
    expect(await contact(cat)).toMatchObject({ lastContactedAt: JUNE, lastReplyAt: null });
    expect(await threadsAbout(ann)).toEqual(["Both", "Bob's"]);
  });

  it("does nothing for somebody with no address, or in another workspace", async () => {
    const theirs = await mail("From Ann", "ann@acme.test", ["us@zarco.test"], MAY);
    const ann = await person({ firstName: "Ann" });
    await attachContacts(workspaceId, [ann]);
    await attachContacts(randomUUID(), [await person({ firstName: "Ann", email: "ann@acme.test" })]);
    await attachContacts(workspaceId, []);
    expect((await thread(theirs.id)).contactId).toBeNull();
  });

  it("finds a conversation by what it says or who is on it, and not by how that is stored", async () => {
    await mail("Renewal", "ann@acme.test", ["us@zarco.test"], MAY, { body: "50% off the O'Brien_licence" });
    await mail("Lunch", "bob@else.test", ["us@zarco.test"], JUNE, { cc: ["finance@acme.test"] });
    const search = async (q: string, who: "mine" | "everyone" = "everyone") =>
      (await listThreads(workspaceId, userId, { who, show: null, q, page: 1 })).threads.map((row) => row.subject);
    expect(await search("obrien")).toEqual([]);
    expect(await search("o'brien_l")).toEqual(["Renewal"]);
    expect(await search("50% OFF", "mine")).toEqual(["Renewal"]);
    expect(await search("finance@acme")).toEqual(["Lunch"]);
    expect(await search("lunch")).toEqual(["Lunch"]);
    expect(await search('"email"')).toEqual([]);
    expect(await search("lu")).toEqual(["Lunch"]);
  });

  it("shows only the fuller copy of a conversation two of us have", async () => {
    const first = await mail("Shared", "ann@acme.test", ["us@zarco.test", "me@zarco.test"], MAY);
    const second = await mail("Shared", "ann@acme.test", ["us@zarco.test", "me@zarco.test"], MAY);
    const [{ key }] = await db.select({ key: t.emailMessages.internetMessageId }).from(t.emailMessages).where(eq(t.emailMessages.threadId, first.id));
    await db.update(t.emailMessages).set({ internetMessageId: key }).where(eq(t.emailMessages.threadId, second.id));
    await db.update(t.emailThreads).set({ messageCount: 2 }).where(eq(t.emailThreads.id, second.id));
    const ann = await person({ firstName: "Ann", email: "ann@acme.test" });
    const about = await threadsOf(workspaceId, { type: "contact", id: ann }, 20);
    expect([about.total, about.threads.map((row) => row.id)]).toEqual([1, [second.id]]);
    const found = await listThreads(workspaceId, userId, { who: "everyone", show: null, q: "shared", page: 1 });
    expect([found.total, found.threads.map((row) => row.id)]).toEqual([1, [second.id]]);
  });
});
