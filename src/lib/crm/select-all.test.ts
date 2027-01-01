import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Small enough to run past without filling a table.
vi.mock("./views", async (original) => ({ ...(await original<typeof import("./views")>()), MAX_SELECTION: 3 }));

import { db } from "@/lib/db";
import { contacts, organizations, workspaces } from "@/lib/db/schema";

import { readContactList } from "./contacts-filters";
import { listContacts, matchingContactIds } from "./contacts-queries";
import { readCompanyList } from "./organizations-filters";
import { listCompanies, matchingCompanyIds } from "./organizations-queries";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("select all, on a list longer than can be selected", () => {
  it("takes the top of the list as it is sorted", async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    const [{ id }] = await db.insert(workspaces).values({ name: "T", slug: `t-${userId}`, ownerId: userId }).returning();
    const names = ["Eve", "Bea", "Dan", "Ann", "Cat"];
    await db.insert(contacts).values(names.map((firstName) => ({ workspaceId: id, firstName })));
    await db.insert(organizations).values(names.map((name) => ({ workspaceId: id, name })));
    const viewer = { id, userId };
    for (const dir of ["asc", "desc"]) {
      const people = readContactList({ sort: "name", dir });
      const shown = (await listContacts(viewer, people, 1)).rows.map((r) => r.id);
      expect(await matchingContactIds(viewer, people)).toEqual(shown.slice(0, 3));
      const companies = readCompanyList({ sort: "name", dir });
      const listed = (await listCompanies(viewer, companies, 1)).rows.map((r) => r.id);
      expect(await matchingCompanyIds(viewer, companies)).toEqual(listed.slice(0, 3));
    }
  });
});
