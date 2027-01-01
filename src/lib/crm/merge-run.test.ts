import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { deleteContacts } from "./contacts-delete";
import { mergeCompanies, mergeContacts, mergedInto } from "./merge-run";
import { deleteCompanies } from "./organizations-delete";
import type { Viewer } from "./views";

// Runs against a real database, because the point is what Postgres ends up
// with. It makes its own workspace and leaves the rest alone:
//
//   TEST_DATABASE_URL=postgresql://… pnpm test merge-run
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

let viewer: Viewer;

const one = async <T>(query: Promise<T[]>) => (await query)[0];
const contact = (values: Partial<typeof t.contacts.$inferInsert>) =>
  one(db.insert(t.contacts).values({ workspaceId: viewer.id, ...values }).returning());
const company = (values: Partial<typeof t.organizations.$inferInsert> & { name: string }) =>
  one(db.insert(t.organizations).values({ workspaceId: viewer.id, ...values }).returning());
const versions = (keep: { updatedAt: Date }, gone: { updatedAt: Date }) => ({
  keep: keep.updatedAt.toISOString(),
  gone: gone.updatedAt.toISOString(),
});

/** One of everything that can point at a contact or a company, pointing at these two. */
async function everythingAbout(contactId: string, organizationId: string) {
  const ws = { workspaceId: viewer.id };
  const both = { ...ws, contactId, organizationId };
  const tag = randomUUID().slice(0, 8);
  const deal = await one(
    db.insert(t.deals).values({ ...ws, name: `Deal ${tag}`, organizationId, primaryContactId: contactId }).returning(),
  );
  const quote = await one(
    db.insert(t.quotes).values({ ...both, quoteNumber: `Q-${tag}`, dealId: deal.id }).returning(),
  );
  await db.insert(t.contracts).values({ ...ws, name: tag, organizationId, startDate: "2027-01-01", endDate: "2028-01-01" });
  await db.insert(t.projects).values({ ...ws, name: tag, organizationId });
  await db.insert(t.dealContacts).values({ ...ws, dealId: deal.id, contactId, role: "champion" });
  const list = await one(
    db.insert(t.mailingLists).values({ ...ws, name: tag, filters: { organizationIds: [organizationId] } }).returning(),
  );
  await db.insert(t.mailingListMembers).values({ ...ws, listId: list.id, contactId });
  const sequence = await one(db.insert(t.sequences).values({ ...ws, name: tag }).returning());
  const enrollment = await one(
    db.insert(t.sequenceEnrollments).values({ ...ws, sequenceId: sequence.id, contactId, nextStep: 1 }).returning(),
  );
  const mailbox = await one(
    db
      .insert(t.mailboxes)
      .values({ ...ws, userId: viewer.userId, email: `${tag}@zarco.test`, tokensEnc: "x", tokenExpiresAt: new Date() })
      .returning(),
  );
  const thread = await one(
    db
      .insert(t.emailThreads)
      .values({ ...both, mailboxId: mailbox.id, providerThreadId: tag, lastMessageAt: new Date(), lastDirection: "in" })
      .returning(),
  );
  const campaign = await one(
    db.insert(t.emailCampaigns).values({ ...ws, name: tag, subject: tag, bodyHtml: "", fromEmail: "a@b.test" }).returning(),
  );
  const send = await one(
    db
      .insert(t.emailSends)
      .values({ ...ws, campaignId: campaign.id, contactId, toEmail: "x@y.test", subject: tag, bodyHtml: "" })
      .returning(),
  );
  const licence = await one(
    db
      .insert(t.licenceAccounts)
      .values({ ...ws, externalId: tag, organizationId, slug: tag, name: tag, status: "active" })
      .returning(),
  );
  await db.insert(t.invoices).values({
    ...ws, source: "licensing", externalId: tag, number: tag, organizationId, customerName: tag,
    status: "issued", issueDate: "2027-01-01", dueDate: "2027-02-01",
  });
  for (const subject of [{ subjectType: "contact" as const, subjectId: contactId }, { subjectType: "organization" as const, subjectId: organizationId }]) {
    await db.insert(t.activities).values({ ...ws, ...subject, type: "call", subject: `Call ${tag}` });
    await db.insert(t.tasks).values({ ...ws, ...subject, title: `Task ${tag}` });
  }
  await db.insert(t.notifications).values([
    { ...ws, userId: viewer.userId, kind: "email_replied", title: tag, href: `/contacts/${contactId}` },
    { ...ws, userId: viewer.userId, kind: "other", title: tag, href: `/organizations/${organizationId}?tab=email` },
  ]);
  await db.insert(t.savedViews).values({ ...ws, entity: "contacts", name: tag, query: `company=${organizationId}` });
  return { deal, quote, list, sequence, enrollment, campaign, send, licence, thread };
}

/** Every column in the database that still holds this id, however it is stored. */
async function whereIs(id: string): Promise<string[]> {
  const columns = await db.execute<{ table_name: string; column_name: string }>(sql`
    select c.table_name, c.column_name from information_schema.columns c
    join information_schema.tables i using (table_schema, table_name)
    where c.table_schema = 'public' and i.table_type = 'BASE TABLE' and c.data_type in ('uuid', 'text', 'jsonb')`);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const rows = await db.execute(sql`
      select 1 from ${sql.identifier(table_name)} where ${sql.identifier(column_name)}::text like ${`%${id}%`} limit 1`);
    if (rows.length) found.push(`${table_name}.${column_name}`);
  }
  return found.sort();
}

describe.skipIf(!url)("against a real database", () => {
  beforeEach(async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    const workspace = await one(
      db.insert(t.workspaces).values({ name: "Merge test", slug: `merge-${userId}`, ownerId: userId }).returning(),
    );
    viewer = { id: workspace.id, userId };
  });

  it("leaves nothing pointing at a merged contact, and loses nothing", async () => {
    const acme = await company({ name: "Acme" });
    const keep = await contact({ firstName: "Tom", lastName: "O'Neil", email: "tom@acme.test", tags: ["a"], organizationId: acme.id });
    const gone = await contact({ firstName: "T", phone: "020 7946 0000", tags: ["b"], lastContactedAt: new Date("2026-12-01") });
    const mine = await everythingAbout(keep.id, acme.id);
    const theirs = await everythingAbout(gone.id, acme.id);

    const result = await mergeContacts(viewer, { keepId: keep.id, goneId: gone.id, choices: {}, versions: versions(keep, gone) });
    expect(result).toEqual({ merged: keep.id });

    expect(await whereIs(gone.id)).toEqual(["audit_log.before", "audit_log.entity_id"]);
    const after = await one(db.select().from(t.contacts).where(eq(t.contacts.id, keep.id)));
    expect(after).toMatchObject({ firstName: "Tom", lastName: "O'Neil", email: "tom@acme.test", phone: "020 7946 0000", tags: ["a", "b"] });
    expect(after.lastContactedAt).toEqual(new Date("2026-12-01"));

    const counts = await one(
      db.execute<Record<string, number>>(sql`select
        (select count(*)::int from deals where primary_contact_id = ${keep.id}) deals,
        (select count(*)::int from quotes where contact_id = ${keep.id}) quotes,
        (select count(*)::int from deal_contacts where contact_id = ${keep.id}) deal_contacts,
        (select count(*)::int from mailing_list_members where contact_id = ${keep.id}) lists,
        (select count(*)::int from sequence_enrollments where contact_id = ${keep.id} and status = 'active') sequences,
        (select count(*)::int from email_sends where contact_id = ${keep.id} and status = 'queued') sends,
        (select count(*)::int from email_threads where contact_id = ${keep.id}) threads,
        (select count(*)::int from activities where subject_type = 'contact' and subject_id = ${keep.id}) activities,
        (select count(*)::int from tasks where subject_type = 'contact' and subject_id = ${keep.id}) tasks`) as unknown as Promise<Record<string, number>[]>,
    );
    // The extra timeline entry says that they were merged.
    expect(counts).toEqual({ deals: 2, quotes: 2, deal_contacts: 2, lists: 2, sequences: 2, sends: 2, threads: 2, activities: 3, tasks: 2 });

    const log = await one(db.select().from(t.auditLog).where(and(eq(t.auditLog.workspaceId, viewer.id), eq(t.auditLog.action, "contact.merged"))));
    expect(log).toMatchObject({ entityId: gone.id, actorId: viewer.userId, before: { firstName: "T", mergedInto: keep.id } });
    expect((log.before as { moved: Record<string, string[]> }).moved["deals.primary_contact_id"]).toEqual([theirs.deal.id]);
    expect(await mergedInto(viewer.id, "contact", gone.id)).toBe(keep.id);
    expect(mine.deal.id).not.toBe(theirs.deal.id);
  });

  it("settles lists, deals, sequences and campaigns that both were in", async () => {
    const acme = await company({ name: "Acme" });
    const keep = await contact({ firstName: "Ann", email: "ann@acme.test" });
    const gone = await contact({ firstName: "Anne", email: "anne@old.test" });
    const a = await everythingAbout(keep.id, acme.id);
    const ws = { workspaceId: viewer.id, contactId: gone.id };
    await db.update(t.dealContacts).set({ role: null }).where(eq(t.dealContacts.contactId, keep.id));
    await db.insert(t.dealContacts).values({ ...ws, dealId: a.deal.id, role: "finance" });
    await db.insert(t.mailingListMembers).values({ ...ws, listId: a.list.id });
    // Further along than the one that stays, so this is the one to carry on with.
    await db.insert(t.sequenceEnrollments).values({ ...ws, sequenceId: a.sequence.id, nextStep: 3 });
    await db.insert(t.emailSends).values({ ...ws, campaignId: a.campaign.id, toEmail: "anne@old.test", subject: "", bodyHtml: "" });
    await db.insert(t.suppressions).values([
      { workspaceId: viewer.id, email: "anne@old.test", reason: "unsubscribed" },
    ]);

    expect(await mergeContacts(viewer, { keepId: keep.id, goneId: gone.id, choices: {}, versions: versions(keep, gone) })).toEqual({ merged: keep.id });

    const roles = await db.select({ role: t.dealContacts.role }).from(t.dealContacts).where(eq(t.dealContacts.dealId, a.deal.id));
    expect(roles).toEqual([{ role: "finance" }]);
    const enrolled = await db.select().from(t.sequenceEnrollments).where(eq(t.sequenceEnrollments.contactId, keep.id));
    expect(enrolled.map((e) => [e.status, e.nextStep]).sort()).toEqual([["active", 3], ["stopped", 1]]);
    const sends = await db.select().from(t.emailSends).where(eq(t.emailSends.contactId, keep.id));
    expect(sends.map((s) => s.status).sort()).toEqual(["failed", "queued"]);
    const optedOut = await db.select({ email: t.suppressions.email }).from(t.suppressions).where(eq(t.suppressions.workspaceId, viewer.id));
    expect(optedOut.map((s) => s.email).sort()).toEqual(["ann@acme.test", "anne@old.test"]);
  });

  it.each(["the one that stays", "the one that goes"])("ends a sequence for both when %s had answered it", async (who) => {
    const keep = await contact({ firstName: "Ann", email: "ann@acme.test" });
    const gone = await contact({ firstName: "Anne", email: "anne@old.test" });
    const ws = { workspaceId: viewer.id };
    const sequence = await one(db.insert(t.sequences).values({ ...ws, name: "New prospect" }).returning());
    const [answered, waiting] = who === "the one that stays" ? [keep, gone] : [gone, keep];
    await db.insert(t.sequenceEnrollments).values([
      { ...ws, sequenceId: sequence.id, contactId: answered.id, status: "replied", stoppedReason: "replied", nextStep: 1 },
      { ...ws, sequenceId: sequence.id, contactId: waiting.id, status: "active", nextStep: 1, nextRunAt: new Date() },
    ]);
    expect(await mergeContacts(viewer, { keepId: keep.id, goneId: gone.id, choices: {}, versions: versions(keep, gone) })).toEqual({ merged: keep.id });
    const enrolled = await db.select().from(t.sequenceEnrollments).where(eq(t.sequenceEnrollments.contactId, keep.id));
    expect(enrolled.map((e) => [e.status, e.nextRunAt])).toEqual([["replied", null], ["replied", null]]);
  });

  it("leaves nothing pointing at a merged company", async () => {
    const keep = await company({ name: "Meridian Legal LLP", domain: "meridian.test" });
    const gone = await company({ name: "Meridian Legal", kind: "customer", city: "Leeds", tags: ["law"] });
    const child = await company({ name: "Meridian Wills", parentId: gone.id });
    const person = await contact({ firstName: "Jo", organizationId: gone.id });
    await everythingAbout(person.id, gone.id);

    expect(await mergeCompanies(viewer, { keepId: keep.id, goneId: gone.id, choices: {}, versions: versions(keep, gone) })).toEqual({ merged: keep.id });

    expect(await whereIs(gone.id)).toEqual(["audit_log.before", "audit_log.entity_id"]);
    const after = await one(db.select().from(t.organizations).where(eq(t.organizations.id, keep.id)));
    expect(after).toMatchObject({ name: "Meridian Legal LLP", domain: "meridian.test", kind: "customer", city: "Leeds", tags: ["law"] });
    const moved = await one(db.select().from(t.organizations).where(eq(t.organizations.id, child.id)));
    expect(moved.parentId).toBe(keep.id);
  });

  it("does not make a company its own parent or build a loop", async () => {
    const top = await company({ name: "Top" });
    const keep = await company({ name: "Child", parentId: top.id });
    expect(await mergeCompanies(viewer, { keepId: keep.id, goneId: top.id, choices: {}, versions: versions(keep, top) })).toEqual({ merged: keep.id });
    expect((await one(db.select().from(t.organizations).where(eq(t.organizations.id, keep.id)))).parentId).toBeNull();

    // grand → parent → child, merging grand into a company whose parent is child.
    const grand = await company({ name: "Grand" });
    const parent = await company({ name: "Parent", parentId: grand.id });
    const lower = await company({ name: "Lower", parentId: parent.id });
    const other = await company({ name: "Other", parentId: lower.id });
    expect(await mergeCompanies(viewer, { keepId: other.id, goneId: grand.id, choices: {}, versions: versions(other, grand) })).toEqual({ merged: other.id });
    expect((await one(db.select().from(t.organizations).where(eq(t.organizations.id, other.id)))).parentId).toBeNull();
  });

  it("refuses a stale choice, a missing record, itself and another workspace's", async () => {
    const keep = await contact({ firstName: "A" });
    const gone = await contact({ firstName: "B" });
    const ask = { keepId: keep.id, goneId: gone.id, choices: {}, versions: versions(keep, gone) };
    await db.update(t.contacts).set({ firstName: "B2", updatedAt: new Date(Date.now() + 5000) }).where(eq(t.contacts.id, gone.id));
    expect(await mergeContacts(viewer, ask)).toHaveProperty("error");
    expect(await mergeContacts(viewer, { ...ask, goneId: keep.id })).toHaveProperty("error");
    expect(await mergeContacts({ id: randomUUID(), userId: viewer.userId }, ask)).toHaveProperty("error");
    expect(await db.select().from(t.contacts).where(eq(t.contacts.workspaceId, viewer.id))).toHaveLength(2);
  });

  it("lets only one of two people merge the same pair", async () => {
    const a = await contact({ firstName: "A" });
    const b = await contact({ firstName: "B" });
    const results = await Promise.all([
      mergeContacts(viewer, { keepId: a.id, goneId: b.id, choices: {}, versions: versions(a, b) }),
      mergeContacts(viewer, { keepId: b.id, goneId: a.id, choices: {}, versions: versions(b, a) }),
    ]);
    expect(results.filter((r) => "merged" in r)).toHaveLength(1);
    expect(await db.select().from(t.contacts).where(eq(t.contacts.workspaceId, viewer.id))).toHaveLength(1);
  });

  it("deletes a contact, stops their email and keeps the quote's name", async () => {
    const acme = await company({ name: "Acme" });
    const person = await contact({ firstName: "Zoë", lastName: "Ünal", email: "zoe@acme.test" });
    const about = await everythingAbout(person.id, acme.id);
    expect(await deleteContacts(viewer, [person.id, randomUUID()])).toBe(1);
    const quote = await one(db.select().from(t.quotes).where(eq(t.quotes.id, about.quote.id)));
    expect(quote).toMatchObject({ contactId: null, recipientName: "Zoë Ünal", recipientEmail: "zoe@acme.test" });
    const send = await one(db.select().from(t.emailSends).where(eq(t.emailSends.id, about.send.id)));
    expect(send).toMatchObject({ status: "failed", contactId: null });
    const log = await one(db.select().from(t.auditLog).where(and(eq(t.auditLog.workspaceId, viewer.id), eq(t.auditLog.action, "contact.deleted"))));
    expect(log.before).toMatchObject({ firstName: "Zoë", activities: [{ type: "call" }], tasks: [{ status: "todo" }] });
    expect(await deleteContacts(viewer, [person.id])).toBe(0);
  });

  it("keeps a company that has quotes and deletes the rest", async () => {
    const busy = await company({ name: "Busy" });
    const idle = await company({ name: "Idle" });
    const person = await contact({ firstName: "Jo", organizationId: idle.id });
    await everythingAbout(person.id, busy.id);
    const result = await deleteCompanies(viewer, [busy.id, idle.id]);
    expect(result).toEqual({ deleted: 1, kept: [{ id: busy.id, name: "Busy", reason: "1 quote and 1 contract" }] });
    expect((await one(db.select().from(t.contacts).where(eq(t.contacts.id, person.id)))).organizationId).toBeNull();
  });
});
