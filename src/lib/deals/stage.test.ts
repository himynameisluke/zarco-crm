import { and, asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";

import { changeDealStage, createDealRecord } from "./stage";

describe.skipIf(!testDatabase)("closing a deal, against a real database", () => {
  let ws: TestWorkspace;
  let dealId: string;
  const change = (by: string, move: Parameters<typeof changeDealStage>[0]["move"], more: object = {}) =>
    changeDealStage({ workspaceId: ws.id, dealId, userId: by, from: "negotiation", move, announce: false, ...more });
  const deal = () => one(db.select().from(t.deals).where(eq(t.deals.id, dealId)));
  const timeline = () =>
    db
      .select({ subject: t.activities.subject, body: t.activities.body, by: t.activities.createdBy })
      .from(t.activities)
      .where(and(eq(t.activities.workspaceId, ws.id), eq(t.activities.subjectId, dealId)))
      .orderBy(asc(t.activities.occurredAt));

  beforeEach(async () => {
    ws = await testWorkspace();
    dealId = (await one(db.insert(t.deals).values({ workspaceId: ws.id, name: "Acme", stage: "negotiation" }).returning())).id;
  });

  it("is refused once a colleague has closed it, even the same way", async () => {
    expect(await change(ws.userId, { to: "won", closeDate: "2026-12-01" }, { valueIfEmpty: { pence: 500_000, orStop: true } })).toMatchObject({ ok: true });
    const first = await deal();
    const second = await change(ws.colleagueId, { to: "won", closeDate: "2026-12-20" }, { valueIfEmpty: { pence: 900_000, orStop: true } });
    expect(second).toEqual({ ok: false, problem: "moved", stage: "won" });
    expect(await deal()).toEqual(first);
    expect(first).toMatchObject({ stage: "won", closeDate: "2026-12-01", valuePence: 500_000 });
    expect(await timeline()).toHaveLength(1);
  });

  it("makes a customer of the company and the main contact when it is won, and only then", async () => {
    const company = (kind: string) =>
      one(db.insert(t.organizations).values({ workspaceId: ws.id, name: kind, kind }).returning());
    const kindOf = async (id: string) => (await one(db.select().from(t.organizations).where(eq(t.organizations.id, id)))).kind;
    const [prospect, partner] = [await company("prospect"), await company("partner")];
    const contact = await one(
      db.insert(t.contacts).values({ workspaceId: ws.id, firstName: "Jo", organizationId: prospect.id }).returning(),
    );
    await db.update(t.deals).set({ organizationId: prospect.id, primaryContactId: contact.id }).where(eq(t.deals.id, dealId));
    await change(ws.userId, { to: "lost", lostReason: "Price" });
    expect(await kindOf(prospect.id)).toBe("prospect");
    await change(ws.userId, { to: "won" }, { from: "lost" });
    expect(await kindOf(prospect.id)).toBe("customer");
    expect((await one(db.select().from(t.contacts).where(eq(t.contacts.id, contact.id)))).lifecycleStage).toBe("customer");

    await createDealRecord({ workspaceId: ws.id, userId: ws.userId, move: { to: "won" }, values: { name: "Two", organizationId: partner.id } });
    expect(await kindOf(partner.id)).toBe("partner");
  });

  it("keeps the first reason when two people lose it", async () => {
    await change(ws.userId, { to: "lost", lostReason: "Price" });
    expect(await change(ws.colleagueId, { to: "lost", lostReason: "Went quiet" })).toMatchObject({ problem: "moved" });
    expect((await deal()).lostReason).toBe("Price");
  });

  it("does not put a value over one that a colleague has just typed", async () => {
    await db.update(t.deals).set({ valuePence: 750_000 }).where(eq(t.deals.id, dealId));
    expect(await change(ws.userId, { to: "won" }, { valueIfEmpty: { pence: 1, orStop: true } })).toEqual({ ok: false, problem: "valued" });
    expect(await deal()).toMatchObject({ stage: "negotiation", valuePence: 750_000 });
    await change(ws.userId, { to: "won" }, { valueIfEmpty: { pence: 1 } });
    expect(await deal()).toMatchObject({ stage: "won", valuePence: 750_000 });
  });

  it("says on the timeline when the day or the reason is put right afterwards", async () => {
    await change(ws.userId, { to: "lost", closeDate: "2026-12-01", lostReason: "Price" });
    await change(ws.colleagueId, { to: "lost", closeDate: "2026-12-02", lostReason: "Went quiet" }, { from: "lost" });
    await change(ws.colleagueId, { to: "lost" }, { from: "lost", set: { nextStep: null } });
    const entries = await timeline();
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ by: ws.colleagueId, subject: "Corrected how it was lost" });
    expect(entries[1].body).toContain("2 Dec");
    expect(entries[1].body).toContain("It was: Price");
  });
});
