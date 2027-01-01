import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ id: "", userId: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/workspace/current", () => ({ requireCurrentWorkspace: async () => current }));

import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";
import { getDealLinks } from "@/lib/deals/detail";
import { getSidebarCounts } from "@/lib/nav/counts";
import { addDays } from "@/lib/renewals/dates";
import { runRenewals } from "@/lib/renewals/job";
import { getRenewals } from "@/lib/renewals/queries";
import { getRecurringRevenue } from "@/lib/reports/recurring";

import { renewContract } from "./actions";

const TODAY = businessDateString();
const day = (n: number) => addDays(TODAY, n);

describe.skipIf(!testDatabase)("renewing, against a real database", () => {
  let ws: TestWorkspace;
  const contract = async (values: Partial<typeof t.contracts.$inferInsert> = {}) =>
    one(
      db
        .insert(t.contracts)
        .values({ workspaceId: ws.id, name: "Support", startDate: day(-345), endDate: day(19), valuePence: 100_000, billingPeriod: "annual", ...values })
        .returning(),
    );
  const deal = async (stage: typeof t.deals.$inferInsert.stage, values: Partial<typeof t.deals.$inferInsert> = {}) =>
    one(db.insert(t.deals).values({ workspaceId: ws.id, name: "Renewal", stage, ...values }).returning());
  const contractNow = (id: string) => one(db.select().from(t.contracts).where(eq(t.contracts.id, id)));
  const dealNow = (id: string) => one(db.select().from(t.deals).where(eq(t.deals.id, id)));
  const renew = (c: typeof t.contracts.$inferSelect, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ endDate: day(384), valuePence: "1,200", ...fields })) form.set(key, value);
    return renewContract(c.id, c.updatedAt.toISOString(), null, form);
  };
  const told = () =>
    db
      .select({ title: t.notifications.title, body: t.notifications.body })
      .from(t.notifications)
      .where(and(eq(t.notifications.workspaceId, ws.id), eq(t.notifications.userId, ws.userId)));

  beforeEach(async () => {
    ws = await testWorkspace();
    Object.assign(current, ws);
  });

  it("goes on counting the term that is running, and then the new one, with no gap", async () => {
    const before = await contract();
    expect(await renew(before, {})).toBeNull();
    const after = await contractNow(before.id);
    expect(after).toMatchObject({ valuePence: 120_000, endDate: day(384) });
    for (const [on, pence] of [[TODAY, 100_000], [addDays(after.startDate, -1), 100_000], [after.startDate, 120_000]] as const) {
      expect([on, (await getRecurringRevenue(ws.id, on)).arrPence]).toEqual([on, pence]);
    }
    expect(await getRecurringRevenue(ws.id)).toMatchObject({ activeCount: 1, endingSoon: 0, renewedThisQuarter: 1 });
    expect(await runRenewals(ws.id)).toEqual({ renewed: 0, lapsed: 0, endingSoon: 0 });
  });

  it("starts the quarter at midnight in the UK, which in summer is 11pm the day before in UTC", async () => {
    const renewedAt = async (createdAt: string) => {
      const { id } = await contract();
      await db.insert(t.auditLog).values({
        workspaceId: ws.id, via: "web", action: "contract.renewed", entityType: "contract", entityId: id, summary: "Renewed", createdAt: new Date(createdAt),
      });
    };
    await renewedAt("2026-06-30T22:59:00Z");
    await renewedAt("2026-06-30T23:01:00Z");
    expect((await getRecurringRevenue(ws.id, "2026-07-10")).renewedThisQuarter).toBe(1);
  });

  it("starts a new term for one that has already ended", async () => {
    const before = await contract({ endDate: day(-5) });
    expect((await getRecurringRevenue(ws.id)).arrPence).toBe(0);
    await renew(before, {});
    expect((await getRecurringRevenue(ws.id)).arrPence).toBe(120_000);
  });

  it("marks the renewal deal as won with it, and keeps the two linked", async () => {
    const open = await deal("proposal");
    const before = await contract({ renewalDealId: open.id });
    expect(await renew(before, { winDealFrom: "proposal" })).toBeNull();
    expect(await dealNow(open.id)).toMatchObject({ stage: "won", valuePence: 120_000, closeDate: TODAY });
    expect((await contractNow(before.id)).renewalDealId).toBeNull();
    expect((await getDealLinks(ws.id, open.id)).renewed.map((c) => c.id)).toEqual([before.id]);
  });

  it("leaves the renewal deal alone when that was unticked", async () => {
    const open = await deal("proposal", { valuePence: 90_000 });
    await renew(await contract({ renewalDealId: open.id }), {});
    expect(await dealNow(open.id)).toMatchObject({ stage: "proposal", valuePence: 90_000 });
  });

  it("renews nothing when a colleague has just moved the deal", async () => {
    const lost = await deal("lost");
    const before = await contract({ renewalDealId: lost.id });
    expect(await renew(before, { winDealFrom: "proposal" })).toMatchObject({ error: expect.stringContaining("just changed the renewal deal") });
    expect(await contractNow(before.id)).toEqual(before);
  });

  it("asks for a contract to be renewed once its deal is won, and lapses it two weeks after saying so", async () => {
    const open = await deal("proposal");
    const ended = await contract({ endDate: day(-60), renewalDealId: open.id });
    await runRenewals(ws.id);
    expect(await told()).toMatchObject([{ body: expect.stringContaining("still to be finished") }]);
    // Told long ago, and the deal won today: the two weeks start again from there.
    await db.update(t.auditLog).set({ createdAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(t.auditLog.workspaceId, ws.id));
    await db.update(t.deals).set({ stage: "won", stageChangedAt: new Date() }).where(eq(t.deals.id, open.id));
    expect(await runRenewals(ws.id)).toMatchObject({ lapsed: 0 });
    expect((await told()).some((n) => n.body?.includes("renewal deal is won, but the contract has not been renewed"))).toBe(true);
    expect(await runRenewals(ws.id, day(13))).toMatchObject({ lapsed: 0 });
    expect(await told()).toHaveLength(2);
    expect(await runRenewals(ws.id, day(14))).toMatchObject({ lapsed: 1 });
    expect((await contractNow(ended.id)).status).toBe("lapsed");
  });

  it("agrees on what is ending: the figure, the table and the sidebar", async () => {
    const won = await deal("won");
    const open = await deal("lead");
    await contract({ name: "nobody" });
    await contract({ name: "ended", endDate: day(-3) });
    await contract({ name: "won", renewalDealId: won.id });
    await contract({ name: "open", renewalDealId: open.id });
    await contract({ name: "rolls", autoRenew: true });
    await contract({ name: "once", billingPeriod: "one_off" });
    await contract({ name: "later", endDate: day(200) });
    const company = await one(db.insert(t.organizations).values({ workspaceId: ws.id, name: "Acme" }).returning());
    const subscription = (plan: string, interval: string) => ({
      plan, interval, status: "active", pricePence: 5_000, periodStart: new Date(`${day(-1)}T00:00:00Z`).toISOString(), periodEnd: new Date(`${day(31)}T12:00:00Z`).toISOString(),
    });
    await db.execute(sql`
      insert into licence_accounts (workspace_id, external_id, organization_id, slug, name, status, subscriptions)
      values (${ws.id}, 'a', ${company.id}, 'a', 'Acme', 'active', ${JSON.stringify([subscription("monthly", "monthly"), subscription("yearly", "annual")])}::jsonb)`);

    const [revenue, rows, sidebar] = await Promise.all([getRecurringRevenue(ws.id), getRenewals(ws.id, 90), getSidebarCounts(ws.id, ws.userId)]);
    const names = (pick: (r: (typeof rows)[number]) => boolean) => rows.filter(pick).map((r) => r.name).sort();
    expect(names((r) => r.band === "soon" || r.band === "notice")).toEqual(["nobody", "open", "won", "yearly"]);
    expect(revenue.endingSoon).toBe(4);
    expect(names((r) => r.band === "rolling")).toEqual(["monthly", "rolls"]);
    expect(names((r) => r.band === "one-off")).toEqual(["once"]);
    expect(names((r) => r.waiting)).toEqual(["ended", "nobody", "won"]);
    expect(Number(sidebar.renewals)).toBe(3);
  });
});
