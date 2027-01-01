import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { addSavedView, changeSavedView, deleteSavedView, getSavedViews } from "./views-saved";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

type Who = Parameters<typeof getSavedViews>[0];
let priya: Who;
let maya: Who;
let admin: Who;

const names = async (who: Who) => (await getSavedViews(who, "contacts")).map((v) => `${v.name}${v.shared ? " shared" : ""}${v.canRemove ? " removable" : ""}`);

describe.skipIf(!url)("saved views", () => {
  beforeEach(async () => {
    const [p, m, a] = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of [p, m, a]) await db.execute(sql`insert into auth.users (id, email) values (${id}, ${`${id}@zarco.test`})`);
    const [{ id }] = await db.insert(t.workspaces).values({ name: "View test", slug: `view-${p}`, ownerId: a }).returning();
    priya = { id, userId: p, role: "member" };
    maya = { id, userId: m, role: "member" };
    admin = { id, userId: a, role: "admin" };
  });

  it("keeps a view its maker's through being shared and back", async () => {
    const id = await addSavedView(priya, "contacts", { name: "Leads", query: "stage=lead", shared: false });
    expect([await names(priya), await names(maya), await names(admin)]).toEqual([["Leads removable"], [], []]);
    expect(await changeSavedView(priya, "contacts", id, { shared: true })).toBeNull();
    expect([await names(priya), await names(maya), await names(admin)]).toEqual([
      ["Leads shared removable"],
      ["Leads shared"],
      ["Leads shared removable"],
    ]);
    expect(await changeSavedView(admin, "contacts", id, { shared: false })).toBeNull();
    expect([await names(priya), await names(maya), await names(admin)]).toEqual([["Leads removable"], [], []]);
  });

  it("lets anyone improve a shared view, but only its maker or an admin take it away", async () => {
    const id = await addSavedView(priya, "contacts", { name: "Leads", query: "stage=lead", shared: true });
    expect(await changeSavedView(maya, "contacts", id, { name: "New leads", query: "stage=lead&sort=score" })).toBeNull();
    expect(await changeSavedView(maya, "contacts", id, { shared: false })).toBe("notYours");
    expect(await deleteSavedView(maya, "contacts", id)).toBe("notYours");
    expect(await names(priya)).toEqual(["New leads shared removable"]);
    expect(await deleteSavedView(priya, "contacts", id)).toBeNull();
    expect(await deleteSavedView(priya, "contacts", id)).toBe("gone");
  });

  it("gives a shared view with no maker on record to the admin who stops sharing it", async () => {
    const [{ id }] = await db
      .insert(t.savedViews)
      .values({ workspaceId: priya.id, entity: "contacts", name: "Old", query: "", shared: true })
      .returning();
    expect(await changeSavedView(priya, "contacts", id, { shared: false })).toBe("notYours");
    expect(await changeSavedView(admin, "contacts", id, { shared: false })).toBeNull();
    expect([await names(priya), await names(admin)]).toEqual([[], ["Old removable"]]);
  });

  it("does not let an admin see or change what somebody has kept to themselves", async () => {
    const id = await addSavedView(priya, "contacts", { name: "Mine", query: "", shared: false });
    expect(await changeSavedView(admin, "contacts", id, { name: "Theirs" })).toBe("gone");
    expect(await deleteSavedView(admin, "contacts", id)).toBe("gone");
    expect(await names(priya)).toEqual(["Mine removable"]);
  });
});
