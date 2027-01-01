import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), after: () => undefined }));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { groupStarts, TASK_GROUPS } from "./groups";
import { getTaskGroups, getTasks } from "./queries";
import { setTaskDone, updateTask } from "./writes";

// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

let who: { workspaceId: string; userId: string };

const add = async (values: Partial<typeof t.tasks.$inferInsert> = {}) => {
  const [task] = await db
    .insert(t.tasks)
    .values({ workspaceId: who.workspaceId, title: "Ring Ann", assignedTo: who.userId, createdBy: who.userId, ...values })
    .returning();
  return task;
};
const saved = async (id: string) => (await db.select().from(t.tasks).where(eq(t.tasks.id, id)))[0];

describe.skipIf(!url)("tasks", () => {
  beforeEach(async () => {
    const userId = randomUUID();
    await db.execute(sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@zarco.test`})`);
    const [workspace] = await db.insert(t.workspaces).values({ name: "Task test", slug: `task-${userId}`, ownerId: userId }).returning();
    who = { workspaceId: workspace.id, userId };
  });

  it("refuses an edit to what somebody else has changed since", async () => {
    const { id } = await add();
    const { version } = (await getTasks({ workspaceId: who.workspaceId, state: "open", limit: 5 })).tasks[0];
    expect(await updateTask(who, id, { title: "Ring Ann at two" }, version)).toMatchObject({ title: "Ring Ann at two" });
    expect(await updateTask(who, id, { title: "Email Ann" }, version)).toBe("stale");
    expect((await saved(id)).title).toBe("Ring Ann at two");
    expect(await updateTask(who, randomUUID(), { title: "Email Ann" }, version)).toBe("gone");
  });

  it("ticks a task that has been edited since the page was loaded", async () => {
    const { id } = await add();
    await updateTask(who, id, { title: "Ring Ann at two" });
    expect(await setTaskDone(who, id, true)).toBe(true);
    expect(await saved(id)).toMatchObject({ status: "done", title: "Ring Ann at two" });
  });

  it("does not open a closed task by saving it, only by unticking it", async () => {
    for (const status of ["done", "cancelled"] as const) {
      const { id } = await add({ status, completedAt: status === "done" ? new Date() : null });
      await updateTask(who, id, { title: "Rang Ann", status: "todo" });
      expect(await saved(id)).toMatchObject({ status, title: "Rang Ann" });
      await setTaskDone(who, id, false);
      expect(await saved(id)).toMatchObject({ status: "todo", completedAt: null });
    }
  });

  it("lists cancelled tasks with the done ones, the latest first", async () => {
    await add({ title: "Done in May", status: "done", completedAt: new Date("2026-05-01") });
    await add({ title: "Cancelled today", status: "cancelled" });
    await add({ title: "Done in June", status: "done", completedAt: new Date("2026-06-01") });
    await add({ title: "To do" });
    const { tasks, total } = await getTasks({ workspaceId: who.workspaceId, state: "done", limit: 2 });
    expect(tasks.map((task) => task.title)).toEqual(["Cancelled today", "Done in June"]);
    expect(total).toBe(3);
  });

  it("counts everything under a heading, however few are shown, and pages the rest", async () => {
    const { today, tomorrow, nextWeek } = groupStarts(new Date());
    const before = (date: Date) => new Date(date.getTime() - 1);
    for (let i = 0; i < 3; i++) {
      await add({ title: `late ${i}`, dueAt: new Date(today.getTime() - (3 - i) * 86_400_000) });
      await add({ title: `undated ${i}`, priority: i === 1 ? "urgent" : "normal" });
    }
    await add({ title: "today", dueAt: today });
    await add({ title: "tonight", dueAt: before(tomorrow) });
    await add({ title: "later", dueAt: nextWeek });
    const scope = { workspaceId: who.workspaceId, assignee: who.userId };
    const groups = await getTaskGroups({ ...scope, perGroup: 2 });
    expect(TASK_GROUPS.map(({ key }) => [key, groups[key].total, groups[key].tasks.map((task) => task.title)])).toEqual([
      ["overdue", 3, ["late 0", "late 1"]],
      ["today", 2, ["today", "tonight"]],
      ["week", 0, []],
      ["later", 1, ["later"]],
      ["none", 3, ["undated 1", "undated 0"]],
    ]);
    expect(groups.total).toBe(9);
    const rest = await getTasks({ ...scope, state: "open", group: "none", limit: 2, offset: 2 });
    expect(rest).toMatchObject({ total: 3, tasks: [{ title: "undated 2" }] });
  });
});
