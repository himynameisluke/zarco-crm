import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { deleteLogged, logActivity, type LoggedActivity } from "./log";
import { getTimeline } from "./queries";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

const MAY = new Date("2026-05-01T09:00:00Z");
const JUNE = new Date("2026-06-01T09:00:00Z");
const JULY = new Date("2026-07-01T09:00:00Z");

let who: { workspaceId: string; userId: string };
let contactId: string;
let organizationId: string;
let dealId: string;

const log = (type: LoggedActivity["type"], at: Date, subject: LoggedActivity["subject"] = { type: "contact", id: contactId }) =>
  logActivity(who, { subject, type, title: `A ${type}`, body: null, at }, "manual");
const dates = async () => {
  const [contact] = await db.select().from(t.contacts).where(eq(t.contacts.id, contactId));
  const [company] = await db.select().from(t.organizations).where(eq(t.organizations.id, organizationId));
  const [deal] = await db.select().from(t.deals).where(eq(t.deals.id, dealId));
  return { contact: contact.lastContactedAt, company: company.lastContactedAt, deal: deal.lastActivityAt };
};

describe.skipIf(!url)("logged activity", () => {
  beforeEach(async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    const [workspace] = await db.insert(t.workspaces).values({ name: "Log test", slug: `log-${userId}`, ownerId: userId }).returning();
    who = { workspaceId: workspace.id, userId };
    const workspaceId = workspace.id;
    [{ id: organizationId }] = await db.insert(t.organizations).values({ workspaceId, name: "Acme" }).returning();
    [{ id: contactId }] = await db
      .insert(t.contacts)
      .values({ workspaceId, firstName: "Ann", email: "ann@acme.test", organizationId })
      .returning();
    [{ id: dealId }] = await db.insert(t.deals).values({ workspaceId, name: "Website", organizationId }).returning();
  });

  it("moves the dates forward, never back, and not for a note", async () => {
    await log("note", JULY);
    expect(await dates()).toEqual({ contact: null, company: null, deal: null });
    await log("call", JUNE);
    await log("meeting", MAY);
    expect(await dates()).toEqual({ contact: JUNE, company: JUNE, deal: null });
    await log("note", JULY, { type: "deal", id: dealId });
    expect(await dates()).toEqual({ contact: JUNE, company: JUNE, deal: JULY });
  });

  it("puts the dates back when the latest is deleted, and records who deleted it", async () => {
    await log("call", MAY);
    const wrong = await log("call", JULY);
    expect(await deleteLogged(who, wrong.id)).toEqual({ type: "contact", id: contactId });
    expect(await dates()).toEqual({ contact: MAY, company: MAY, deal: null });
    const [entry] = await db.select().from(t.auditLog).where(eq(t.auditLog.workspaceId, who.workspaceId));
    expect(entry).toMatchObject({ actorId: who.userId, action: "activity.deleted", entityId: contactId, summary: 'Deleted the call "A call"' });
  });

  it("leaves the dates alone when something older goes, or a note", async () => {
    const older = await log("call", MAY);
    const note = await log("note", JULY);
    await log("call", JUNE);
    await deleteLogged(who, older.id);
    await deleteLogged(who, note.id);
    expect(await dates()).toMatchObject({ contact: JUNE, company: JUNE });
  });

  it("goes back to nothing when there is nothing left", async () => {
    await deleteLogged(who, (await log("call", MAY)).id);
    await deleteLogged(who, (await log("note", MAY, { type: "deal", id: dealId })).id);
    expect(await dates()).toEqual({ contact: null, company: null, deal: null });
  });

  it("still counts mail and meetings that somebody was only one of several in", async () => {
    await db.insert(t.activities).values({
      workspaceId: who.workspaceId,
      type: "meeting",
      source: "calendar_sync",
      subjectType: "organization",
      subjectId: organizationId,
      occurredAt: JUNE,
      metadata: { attendees: [{ email: "bob@acme.test", name: "Bob" }, { email: "ann@acme.test", name: "Ann" }] },
    });
    await deleteLogged(who, (await log("call", JULY)).id);
    expect(await dates()).toMatchObject({ contact: JUNE, company: JUNE });
  });

  it("counts contact about a deal for its company", async () => {
    await log("meeting", MAY, { type: "deal", id: dealId });
    const wrong = await log("call", JULY, { type: "organization", id: organizationId });
    await deleteLogged(who, wrong.id);
    expect(await dates()).toEqual({ contact: null, company: MAY, deal: MAY });
  });

  it("deletes only what was typed in by hand, in this workspace", async () => {
    const synced = await logActivity(
      who,
      { subject: { type: "contact", id: contactId }, type: "call", title: "From an assistant", body: null, at: MAY },
      "mcp",
    );
    expect(await deleteLogged(who, synced.id)).toBeNull();
    const mine = await log("call", MAY);
    expect(await deleteLogged({ ...who, workspaceId: randomUUID() }, mine.id)).toBeNull();
  });

  it("shows a contact what happened on every deal they are on", async () => {
    await db.insert(t.dealContacts).values({ workspaceId: who.workspaceId, dealId, contactId });
    await log("note", MAY, { type: "deal", id: dealId });
    const { items } = await getTimeline({ workspaceId: who.workspaceId, subject: { type: "contact", id: contactId } });
    expect(items.map((i) => [i.title, i.about?.name])).toEqual([["A note", "Website"]]);
  });
});
