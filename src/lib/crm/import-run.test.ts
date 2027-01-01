import { randomUUID } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import type { ImportRow } from "./import";
import { findExisting, importChunk, type ImportSettings } from "./import-run";
import type { Viewer } from "./views";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

let viewer: Viewer;
let settings: ImportSettings;

const rows = (...cells: Array<Record<string, string>>): ImportRow[] => cells.map((c, i) => ({ n: i + 2, cells: c }));
const people = () =>
  db.select().from(t.contacts).where(eq(t.contacts.workspaceId, viewer.id)).orderBy(asc(t.contacts.email));
const companies = () =>
  db.select().from(t.organizations).where(eq(t.organizations.workspaceId, viewer.id)).orderBy(asc(t.organizations.name));
const results = async (entity: "contacts" | "organizations", input: ImportRow[], change: Partial<ImportSettings> = {}) =>
  (await importChunk(viewer, entity, input, { ...settings, ...change })).map((o) => o.result);

describe.skipIf(!url)("importing", () => {
  beforeEach(async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    const [workspace] = await db.insert(t.workspaces).values({ name: "Import test", slug: `import-${userId}`, ownerId: userId }).returning();
    viewer = { id: workspace.id, userId };
    settings = { batchId: randomUUID(), policy: "fill", ownerId: null, tags: ["expo"], createCompanies: true };
  });

  const sheet = rows(
    { fullName: "Ann Ames", email: "Ann@Acme.test", company: "Acme Ltd" },
    { fullName: "Bob Barr", email: "bob@acme.test", company: "ACME Limited" },
    { fullName: "Cat Cole", email: "cat@gmail.com", company: "Cole & Co" },
    { fullName: "Dee", phone: "020" },
    { fullName: "Bad", email: "nope" },
    { fullName: "Ann Ames", email: "ann@acme.test", title: "CTO" },
  );

  it("adds people and one company for each name, and says what it did", async () => {
    expect(await results("contacts", sheet)).toEqual(["added", "added", "added", "added", "failed", "updated"]);
    const saved = await people();
    expect(saved).toHaveLength(4);
    expect(saved[0]).toMatchObject({ email: "ann@acme.test", title: "CTO", tags: ["expo"] });
    expect(await companies()).toMatchObject([
      { name: "Acme Ltd", domain: "acme.test" },
      // Gmail is not their company's domain.
      { name: "Cole & Co", domain: null },
    ]);
    expect(saved[1].organizationId).toBe(saved[0].organizationId);
  });

  it("adds nothing twice when a chunk is sent again, people with no address included", async () => {
    await results("contacts", sheet);
    const before = await people();
    await results("contacts", sheet);
    expect(await people()).toEqual(before);
    expect(await companies()).toHaveLength(2);

    const list = rows({ name: "Zed Ltd" }, { name: "Yew", domain: "yew.test" });
    await results("organizations", list);
    await results("organizations", list);
    expect(await companies()).toHaveLength(4);
  });

  it("adds nothing twice when two chunks arrive at once", async () => {
    await Promise.all([results("contacts", sheet), results("contacts", sheet)]);
    expect(await people()).toHaveLength(4);
    expect(await companies()).toHaveLength(2);
  });

  it("skips, fills in or overwrites those who are here, and logs what was there", async () => {
    await db.insert(t.contacts).values({ workspaceId: viewer.id, firstName: "Annie", email: "ANN@acme.test", tags: ["vip"] });
    const row = rows({ firstName: "Ann", email: "ann@acme.test", title: "CTO" });
    expect(await results("contacts", row, { policy: "skip" })).toEqual(["skipped"]);
    expect((await people())[0]).toMatchObject({ firstName: "Annie", title: null, tags: ["vip"] });
    expect(await results("contacts", row)).toEqual(["updated"]);
    expect((await people())[0]).toMatchObject({ firstName: "Annie", title: "CTO", tags: ["vip", "expo"] });
    expect(await results("contacts", row, { policy: "overwrite" })).toEqual(["updated"]);
    expect((await people())[0]).toMatchObject({ firstName: "Ann", email: "ann@acme.test" });
    const log = await db.select().from(t.auditLog).where(eq(t.auditLog.workspaceId, viewer.id));
    expect(log).toHaveLength(2);
    expect(log.some((entry) => JSON.stringify(entry.before).includes("Annie"))).toBe(true);
  });

  it("matches companies by domain and then by name", async () => {
    await db.insert(t.organizations).values({ workspaceId: viewer.id, name: "Acme Holdings", domain: "acme.test" });
    await db.insert(t.organizations).values({ workspaceId: viewer.id, name: "Birch Ltd" });
    const list = rows({ name: "Acme", website: "https://www.acme.test" }, { name: "Birch Limited", city: "Leeds" }, { name: "New" });
    expect(await findExisting(viewer, "organizations", list)).toEqual([2, 3]);
    expect(await results("organizations", list)).toEqual(["updated", "updated", "added"]);
    expect(await companies()).toMatchObject([{ name: "Acme Holdings" }, { name: "Birch Ltd", city: "Leeds" }, { name: "New" }]);
  });

  it("leaves another team's records alone", async () => {
    const [other] = await db.insert(t.workspaces).values({ name: "Other", slug: `other-${randomUUID()}`, ownerId: viewer.userId }).returning();
    const [theirs] = await db.insert(t.contacts).values({ workspaceId: other.id, email: "ann@acme.test" }).returning();
    expect(await results("contacts", sheet.slice(0, 1), { policy: "overwrite" })).toEqual(["added"]);
    expect((await db.select().from(t.contacts).where(eq(t.contacts.id, theirs.id)))[0]).toEqual(theirs);
  });
});
