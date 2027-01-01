import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { connectMailbox, disconnectMailbox } from "./mailboxes";
import { makeUs, matchMessage } from "./matching";
import { listSuggestions, setIgnored } from "./people";
import { countPrivate, keepPrivate, stopKeepingPrivate } from "./private-mail";
import { loadDirectory, storeMessages } from "./threads";

// Runs against a real database, because the point is what Postgres ends up
// with. It makes its own workspace and leaves the rest alone:
//
//   TEST_DATABASE_URL=postgresql://… pnpm test private-mail
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

type Who = { workspaceId: string; userId: string };
type Mailbox = typeof t.mailboxes.$inferSelect;
let workspaceId: string;

const one = async <T>(query: Promise<T[]>) => (await query)[0];

async function person(name: string): Promise<{ who: Who; box: Mailbox }> {
  const userId = randomUUID();
  await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
  workspaceId ??= "";
  if (!workspaceId) {
    const created = await one(db.insert(t.workspaces).values({ name: "Private test", slug: `private-${userId}`, ownerId: userId }).returning());
    workspaceId = created.id;
  }
  await db.insert(t.workspaceMembers).values({ workspaceId, userId, role: "member" });
  const box = await one(
    db
      .insert(t.mailboxes)
      .values({ workspaceId, userId, email: `${name}-${userId.slice(0, 8)}@zarco.test`, tokensEnc: "x", tokenExpiresAt: new Date() })
      .returning(),
  );
  return { who: { workspaceId, userId }, box };
}

const contact = (email: string, organizationId?: string) =>
  one(db.insert(t.contacts).values({ workspaceId, firstName: email.split("@")[0], email, organizationId }).returning());

/** Stores an email as the sync would. Returns whether it was kept. */
async function store(box: Mailbox, m: { from: string; to?: string[]; cc?: string[]; at: string; id?: string; conversation?: string; subject?: string }) {
  const people = (list: string[]) => list.map((email) => ({ email, name: null }));
  const parties = { from: { email: m.from, name: null }, to: people(m.to ?? [box.email]), cc: people(m.cc ?? []) };
  const directory = await loadDirectory(workspaceId, [m.from, ...(m.to ?? []), ...(m.cc ?? [])]);
  const match = matchMessage(parties, makeUs([box.email]), directory);
  if (!match) throw new Error("not for the CRM");
  const id = m.id ?? randomUUID();
  const stored = await storeMessages(box, [
    {
      ...parties,
      providerMessageId: `${box.id}-${id}`,
      conversationId: m.conversation ?? id,
      internetMessageId: `<${id}@mail.test>`,
      subject: m.subject ?? "Hello",
      snippet: "words",
      bodyText: "words",
      bodyHtml: null,
      hasAttachments: false,
      isRead: true,
      sentAt: new Date(m.at),
      match,
    },
  ]);
  return stored.size === 1;
}

/** Every column of this workspace's rows that still has some words in it. */
async function whereIs(words: string): Promise<string[]> {
  const columns = await db.execute<{ table_name: string; column_name: string }>(sql`
    select c.table_name, c.column_name from information_schema.columns c
    join information_schema.columns w on w.table_schema = c.table_schema and w.table_name = c.table_name and w.column_name = 'workspace_id'
    where c.table_schema = 'public' and c.data_type in ('text', 'jsonb', 'ARRAY')`);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const rows = await db.execute(sql`select 1 from ${sql.identifier(table_name)}
      where workspace_id = ${workspaceId} and ${sql.identifier(column_name)}::text ilike ${`%${words}%`} limit 1`);
    if (rows.length) found.push(`${table_name}.${column_name}`);
  }
  return found.sort();
}

describe.skipIf(!url)("keeping somebody private", () => {
  beforeEach(() => {
    workspaceId = "";
  });

  it("takes out everything from that mailbox, and nothing from a colleague's", async () => {
    const alex = await person("alex");
    const sam = await person("sam");
    const company = await one(db.insert(t.organizations).values({ workspaceId, name: "Client", domain: "client.test" }).returning());
    const jo = await contact("jo@private.test");
    const claire = await contact("claire@client.test", company.id);

    await store(alex.box, { from: "jo@private.test", at: "2026-12-01T10:00:00Z", subject: "Only for Alex" });
    await store(alex.box, { from: "claire@client.test", cc: ["jo@private.test"], at: "2026-12-05T10:00:00Z", subject: "With Claire", conversation: "both" });
    await store(alex.box, { from: "claire@client.test", at: "2026-12-04T10:00:00Z", subject: "Without Jo", conversation: "both" });
    await store(sam.box, { from: "jo@private.test", at: "2026-11-01T10:00:00Z", subject: "For Sam" });
    await db.insert(t.suggestedContacts).values({
      workspaceId, mailboxId: alex.box.id, email: "other@mail.private.test", lastSubject: "Only for Alex", lastSeenAt: new Date(),
    });
    const send = await one(
      db
        .insert(t.emailSends)
        .values({ workspaceId, kind: "direct", mailboxId: alex.box.id, contactId: jo.id, toEmail: "jo@private.test", subject: "Only for Alex", bodyHtml: "", status: "sent", sentAt: new Date("2026-12-02") })
        .returning(),
    );
    await db.insert(t.emailEvents).values({ workspaceId, sendId: send.id, type: "open" });
    await db.insert(t.activities).values([
      { workspaceId, type: "email", source: "system", subjectType: "contact", subjectId: jo.id, subject: "Only for Alex", externalId: `send:${send.id}`, occurredAt: new Date("2026-12-02") },
      { workspaceId, type: "meeting", source: "calendar_sync", subjectType: "contact", subjectId: jo.id, subject: "Only for Alex", createdBy: alex.who.userId, metadata: { attendees: [{ email: "jo@private.test" }] }, occurredAt: new Date("2026-12-03") },
    ]);
    await db.insert(t.auditLog).values({ workspaceId, actorId: alex.who.userId, via: "web", action: "email.sent", entityType: "email", entityId: send.id, summary: "Emailed jo@private.test: Only for Alex" });
    const meeting = (email: string, title: string) => ({
      id: title, title, startsAt: "2030-01-01T10:00:00.000Z", endsAt: "2030-01-01T11:00:00.000Z", attendees: [{ email }], contactId: null, organizationId: null, joinUrl: null,
    });
    await db
      .update(t.mailboxes)
      .set({ syncState: { upcoming: [meeting("jo@private.test", "Only for Alex"), meeting("claire@client.test", "Demo")] } })
      .where(eq(t.mailboxes.id, alex.box.id));
    const sequence = await one(db.insert(t.sequences).values({ workspaceId, name: "s" }).returning());
    await db.insert(t.sequenceEnrollments).values({ workspaceId, sequenceId: sequence.id, contactId: jo.id, mailboxId: alex.box.id });

    const expected = { emails: 3, meetings: 2, suggestions: 1 };
    expect(await countPrivate(alex.who, "private.test")).toEqual(expected);
    expect(await keepPrivate(alex.who, "private.test")).toEqual(expected);

    expect(await whereIs("Only for Alex")).toEqual([]);
    expect(await whereIs("With Claire")).toEqual([]);
    expect(await whereIs("Without Jo")).toContain("email_messages.subject");
    expect(await whereIs("For Sam")).toContain("email_messages.subject");
    expect(await db.select().from(t.emailEvents).where(eq(t.emailEvents.workspaceId, workspaceId))).toEqual([]);
    const thread = await one(db.select().from(t.emailThreads).where(eq(t.emailThreads.mailboxId, alex.box.id)));
    expect(thread).toMatchObject({ messageCount: 1, contactId: claire.id, subject: "Without Jo" });
    expect(await one(db.select().from(t.sequenceEnrollments).where(eq(t.sequenceEnrollments.sequenceId, sequence.id)))).toMatchObject({ status: "stopped" });

    // "Last contacted" comes from what is left: Sam's email with Jo, and Claire's other one.
    const dates = async (id: string) => (await one(db.select().from(t.contacts).where(eq(t.contacts.id, id)))).lastContactedAt?.toISOString();
    expect(await dates(jo.id)).toBe("2026-11-01T10:00:00.000Z");
    expect(await dates(claire.id)).toBe("2026-12-04T10:00:00.000Z");
    const client = await one(db.select().from(t.organizations).where(eq(t.organizations.id, company.id)));
    expect(client.lastContactedAt?.toISOString()).toBe("2026-12-04T10:00:00.000Z");

    // The history says it happened, without the address.
    const log = await one(db.select().from(t.auditLog).where(and(eq(t.auditLog.workspaceId, workspaceId), eq(t.auditLog.action, "mailbox.private_added"))));
    expect(log.summary).not.toContain("private.test");
  });

  it("lets nothing more in until it is off the list", async () => {
    const alex = await person("alex");
    await contact("jo@private.test");
    await keepPrivate(alex.who, "jo@private.test");
    expect(await store(alex.box, { from: "jo@private.test", at: "2026-12-01T10:00:00Z" })).toBe(false);
    expect(await store(alex.box, { from: alex.box.email, to: ["jo@private.test"], at: "2026-12-01T10:00:00Z" })).toBe(false);
    await stopKeepingPrivate(alex.who, "jo@private.test");
    expect(await store(alex.box, { from: "jo@private.test", at: "2026-12-01T10:00:00Z" })).toBe(true);
  });

  it("keeps an email that is being saved at the same moment out too", async () => {
    const alex = await person("alex");
    await contact("jo@private.test");
    for (let i = 0; i < 10; i++) {
      await stopKeepingPrivate(alex.who, "jo@private.test");
      await Promise.all([
        store(alex.box, { from: "jo@private.test", at: "2026-12-01T10:00:00Z" }),
        keepPrivate(alex.who, "jo@private.test"),
      ]);
      expect(await db.select().from(t.emailMessages).where(eq(t.emailMessages.mailboxId, alex.box.id))).toEqual([]);
    }
  });

  it("outlives the mailbox's connection, and does not pass to whoever has the address next", async () => {
    const alex = await person("alex");
    const sam = await person("sam");
    await keepPrivate(alex.who, "jo@private.test");
    await db.insert(t.suggestedContacts).values({ workspaceId, mailboxId: alex.box.id, email: "x@y.test", lastSeenAt: new Date() });
    const tokens = { accessToken: "a", refreshToken: "b", expiresAt: new Date(), scopes: "" };
    vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));

    await disconnectMailbox(alex.who, alex.box.id, true);
    await connectMailbox(alex.who, { email: alex.box.email, displayName: null }, tokens);
    const list = async () => (await one(db.select().from(t.mailboxes).where(eq(t.mailboxes.id, alex.box.id)))).privateAddresses;
    expect(await list()).toEqual(["jo@private.test"]);

    await disconnectMailbox(alex.who, alex.box.id, false);
    await disconnectMailbox(sam.who, sam.box.id, false);
    await db.insert(t.suggestedContacts).values({ workspaceId, mailboxId: alex.box.id, email: "x@y.test", lastSeenAt: new Date() });
    await connectMailbox(sam.who, { email: alex.box.email, displayName: null }, tokens);
    expect(await list()).toEqual([]);
    expect((await listSuggestions(sam.who, "pending", 1)).total).toBe(0);
  });

  it("shows suggested people to the owner of the mailbox they came from, and to nobody else", async () => {
    const alex = await person("alex");
    const sam = await person("sam");
    const same = { workspaceId, email: "x@y.test", lastSeenAt: new Date() };
    const mine = await one(db.insert(t.suggestedContacts).values({ ...same, mailboxId: alex.box.id, lastSubject: "To Alex" }).returning());
    await db.insert(t.suggestedContacts).values({ ...same, mailboxId: sam.box.id, lastSubject: "To Sam" });
    expect((await listSuggestions(alex.who, "pending", 1)).people.map((p) => p.lastSubject)).toEqual(["To Alex"]);
    expect((await listSuggestions(sam.who, "pending", 1)).people.map((p) => p.lastSubject)).toEqual(["To Sam"]);
    expect(await setIgnored(sam.who, [mine.id], true)).toBe(0);
    expect(await setIgnored(alex.who, [mine.id], true)).toBe(1);
  });
});
