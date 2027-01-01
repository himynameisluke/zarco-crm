import { randomUUID } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { readCompanyRow, readContactRow, type ImportRow } from "./import";
import { companyLookup, companyPlanner, contactLookup, contactPlanner, outcomeOf, type ImportSettings } from "./import-plan";
import { importChunk, loadKnown } from "./import-run";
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

  /** What the preview says: the whole file planned at once, before anything is saved. */
  const preview = async (entity: "contacts" | "organizations", input: ImportRow[], change: Partial<ImportSettings> = {}) => {
    const rules = { ...settings, ...change };
    const newId = (kind: string) => `new ${kind}`;
    if (entity === "contacts") {
      const read = input.map((row) => ({ n: row.n, ...readContactRow(row, []) }));
      return read.map(contactPlanner(await loadKnown(db, viewer, entity, contactLookup(read)), rules, [], newId));
    }
    const read = input.map((row) => ({ n: row.n, ...readCompanyRow(row, []) }));
    return read.map(companyPlanner(await loadKnown(db, viewer, entity, companyLookup(read)), rules, [], newId));
  };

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
    expect((await preview("organizations", list)).map((p) => p.match?.name)).toEqual(["Acme Holdings", "Birch Ltd", undefined]);
    expect(await results("organizations", list)).toEqual(["updated", "updated", "added"]);
    expect(await companies()).toMatchObject([{ name: "Acme Holdings" }, { name: "Birch Ltd", city: "Leeds" }, { name: "New" }]);
  });

  it("does what the preview says, however the file is cut up", async () => {
    await db.insert(t.organizations).values([
      { workspaceId: viewer.id, name: "Harbour Lights", domain: "harbour.test" },
      { workspaceId: viewer.id, name: "Council", domain: "town.test" },
    ]);
    await db.insert(t.contacts).values([
      { workspaceId: viewer.id, firstName: "Ann", lastName: "Ames", email: "info@harbour.test", phone: "020" },
      { workspaceId: viewer.id, firstName: "Dee", lastName: "Dunn" },
    ]);
    const list = rows(
      { fullName: "Ann Ames", email: "info@harbour.test", phone: "020" },
      { fullName: "Bob Barr", email: "info@harbour.test", company: "Harbour", companyDomain: "harbour.test" },
      { fullName: "B Barr", email: "info@harbour.test", title: "Buyer" },
      { fullName: "Dee Dunn", phone: "021" },
      { fullName: "Dee Dunn", phone: "021" },
      { fullName: "Eve Eden", email: "eve@parks.test", company: "Parks Department", companyDomain: "town.test" },
      { fullName: "Flo Fox", email: "flo@parks.test", company: "Parks Dept", companyDomain: "https://linkedin.com/company/parks" },
      { fullName: "Eve Eden", company: "Parks Department", notes: "Met twice" },
      { fullName: "Nobody", email: "nope" },
    );
    const planned = await preview("contacts", list);
    const done = [];
    for (let i = 0; i < list.length; i += 2) done.push(...(await importChunk(viewer, "contacts", list.slice(i, i + 2), settings)));
    expect(done).toEqual(planned.map(outcomeOf));
    // Tags are put on everybody, so somebody here already changes even when the file has nothing else new.
    expect(done.map((o) => o.result)).toEqual([
      "updated", "added", "updated", "updated", "unchanged", "added", "added", "updated", "failed",
    ]);
    expect((await companies()).map((c) => [c.name, c.domain])).toEqual([
      ["Council", "town.test"], ["Harbour Lights", "harbour.test"], ["Parks Department", null], ["Parks Dept", "parks.test"],
    ]);
    const sharing = (await people()).filter((p) => p.email === "info@harbour.test").map((p) => [p.firstName, p.title]);
    expect(sharing.sort()).toEqual([["Ann", null], ["Bob", "Buyer"]]);

    const firms = rows(
      { name: "Parks", domain: "town.test" },
      { name: "Town Council", website: "town.test" },
      { name: "Harbour Lights Ltd", website: "https://harbour.test", city: "Poole" },
      { name: "Harbour Lights", city: "Poole" },
    );
    const plannedFirms = await preview("organizations", firms);
    const doneFirms = [];
    for (const firm of firms) doneFirms.push(...(await importChunk(viewer, "organizations", [firm], settings)));
    expect(doneFirms).toEqual(plannedFirms.map(outcomeOf));
    expect(doneFirms.map((o) => o.result)).toEqual(["added", "added", "updated", "unchanged"]);
  });

  it("adds no company for somebody who is left as they are", async () => {
    await db.insert(t.contacts).values({ workspaceId: viewer.id, firstName: "Ann", email: "ann@acme.test" });
    const row = rows({ fullName: "Ann", email: "ann@acme.test", company: "Acme Ltd" });
    expect(await results("contacts", row, { policy: "skip" })).toEqual(["skipped"]);
    expect(await companies()).toEqual([]);
  });

  it("leaves another team's records alone", async () => {
    const [other] = await db.insert(t.workspaces).values({ name: "Other", slug: `other-${randomUUID()}`, ownerId: viewer.userId }).returning();
    const [theirs] = await db.insert(t.contacts).values({ workspaceId: other.id, email: "ann@acme.test" }).returning();
    expect(await results("contacts", sheet.slice(0, 1), { policy: "overwrite" })).toEqual(["added"]);
    expect((await db.select().from(t.contacts).where(eq(t.contacts.id, theirs.id)))[0]).toEqual(theirs);
  });
});
