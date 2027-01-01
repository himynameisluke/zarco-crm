import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const lookUpWebsite = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
// Nothing here goes out on the network.
vi.mock("./website", () => ({ lookUpWebsite }));
vi.mock("./dns", () => ({ lookUpDns: async () => null }));
vi.mock("./registration", () => ({ lookUpRegistration: async () => null }));
vi.mock("./news", () => ({ lookUpNews: async () => null }));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { enrichOrganization } from "./lookup";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

const ADDED = new Date("2026-05-01T09:00:00Z");
const SITE = {
  url: "https://acme-marine.test/", name: "Acme Marine", description: "Marine insurance", logoUrl: null, phone: "0114 496 0000",
  linkedinUrl: null, socials: [], address: null, companyNumber: null, state: "live", badCertificate: false,
};

let workspaceId: string;
let id: string;
const company = async () => (await db.select().from(t.organizations).where(eq(t.organizations.id, id)))[0];

describe.skipIf(!url)("looking a company up", () => {
  beforeEach(async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    [{ id: workspaceId }] = await db.insert(t.workspaces).values({ name: "Look-up test", slug: `look-${userId}`, ownerId: userId }).returning();
    [{ id }] = await db
      .insert(t.organizations)
      .values({ workspaceId, name: "Acme Marine", domain: "acme-marine.test", updatedAt: ADDED })
      .returning();
    lookUpWebsite.mockReset().mockResolvedValue(SITE);
  });

  it("fills what is blank without counting as somebody's edit when nobody asked", async () => {
    await enrichOrganization(workspaceId, id, { automatic: true });
    expect(await company()).toMatchObject({ phone: "0114 496 0000", description: "Marine insurance", updatedAt: ADDED });
  });

  it("counts as an edit when somebody asked", async () => {
    await enrichOrganization(workspaceId, id);
    expect((await company()).updatedAt.getTime()).toBeGreaterThan(ADDED.getTime());
  });

  it("does not replace what was typed while it was looking", async () => {
    lookUpWebsite.mockImplementation(async () => {
      await db.update(t.organizations).set({ phone: "020 7946 0000" }).where(eq(t.organizations.id, id));
      return SITE;
    });
    await enrichOrganization(workspaceId, id, { automatic: true });
    expect(await company()).toMatchObject({ phone: "020 7946 0000", description: "Marine insurance" });
  });
});
