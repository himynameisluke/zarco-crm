import { randomUUID } from "node:crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/enrichment", () => ({ enrichInBackground: vi.fn() }));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";

import { registerActivityTools } from "./activities";
import { registerContactTools } from "./contacts";
import { registerDealTools } from "./deals";
import { registerOrganizationTools } from "./organizations";
import { registerTaskTools } from "./tasks";

// An assistant's answer should be what the website would have said or done.
// Runs against a real database, as merge-run.test.ts does.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

type Tool = { inputSchema: { parse: (v: unknown) => unknown }; handler: (v: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> };
const server = new McpServer({ name: "test", version: "1" });
for (const register of [registerActivityTools, registerContactTools, registerDealTools, registerOrganizationTools, registerTaskTools]) {
  register(server);
}
const tools = (server as unknown as { _registeredTools: Record<string, Tool> })._registeredTools;

let workspaceId: string;
let me: string;
let maya: string;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever JSON the tool gives
async function call(name: string, input: object): Promise<any> {
  const extra = { authInfo: { token: "", clientId: "", scopes: [], extra: { userId: me, workspaceId } } };
  const answer = await tools[name].handler(tools[name].inputSchema.parse(input), extra);
  return JSON.parse(answer.content[0].text);
}
const told = async (userId: string) =>
  (await db.select().from(t.notifications).where(eq(t.notifications.userId, userId))).map((n) => n.title);

describe.skipIf(!url)("assistant tools", () => {
  beforeEach(async () => {
    me = randomUUID();
    maya = randomUUID();
    for (const id of [me, maya]) await db.execute(sql`insert into auth.users (id, email) values (${id}, ${`${id}@zarco.test`})`);
    [{ id: workspaceId }] = await db.insert(t.workspaces).values({ name: "Tool test", slug: `tool-${me}`, ownerId: me }).returning();
    for (const userId of [me, maya]) {
      await db.insert(t.workspaceMembers).values({ workspaceId, userId, role: "member" }).onConflictDoNothing();
    }
  });

  it("log_activity moves the dates a call moves, and refuses one that has not happened", async () => {
    const { created: company } = await call("create_organization", { name: "Acme" });
    const { created: contact } = await call("create_contact", { firstName: "Ann", organizationId: company.id });
    const log = (type: string, occurredAt: string) =>
      call("log_activity", { type, subjectType: "contact", subjectId: contact.id, subject: "Spoke", occurredAt });
    expect((await log("call", "2026-05-01T09:00:00Z")).logged).toMatchObject({ source: "mcp", type: "call" });
    await log("note", "2026-06-01T09:00:00Z");
    expect((await call("get_contact", { id: contact.id })).contact.lastContactedAt).toBe("2026-05-01T09:00:00.000Z");
    expect((await call("get_organization", { id: company.id })).organization.lastContactedAt).toBe("2026-05-01T09:00:00.000Z");
    expect((await log("meeting", "2096-05-01T09:00:00Z")).error).toBe("invalid_input");
  });

  it("list_tasks has everybody's, or one person's, with who each is for and how many there are", async () => {
    await call("create_task", { title: "Mine" });
    await call("create_task", { title: "Maya's", assignedTo: maya });
    await call("create_task", { title: "Maya's second", assignedTo: maya });
    expect(await call("list_tasks", { limit: 1 })).toMatchObject({ count: 1, total: 3 });
    const mine = await call("list_tasks", { assignedTo: "me" });
    expect(mine).toMatchObject({ total: 1, tasks: [{ title: "Mine", assignedTo: me }] });
    const hers = await call("list_tasks", { assignedTo: maya });
    expect(hers.total).toBe(2);
    expect(hers.tasks[0].assigneeName).toBeTruthy();
  });

  it("tells somebody when a task is given to them", async () => {
    await call("create_task", { title: "Mine" });
    const { created } = await call("create_task", { title: "Ring Ann", assignedTo: maya });
    expect(await told(maya)).toEqual(["Ring Ann"]);
    await call("update_task", { id: created.id, assignedTo: me });
    await call("update_task", { id: created.id, assignedTo: maya, title: "Ring Ann today" });
    expect((await told(maya)).sort()).toEqual(["Ring Ann", "Ring Ann today"]);
    expect(await told(me)).toEqual([]);
    expect((await call("update_task", { id: created.id, assignedTo: randomUUID() })).error).toBe("invalid_reference");
  });

  it("saves addresses and domains as the forms do, and points out lookalikes", async () => {
    const first = await call("create_contact", { firstName: "Ann", lastName: "Ames", email: "Ann.Ames@Acme.Test" });
    expect(first).toMatchObject({ created: { email: "ann.ames@acme.test" }, possibleDuplicates: [] });
    const second = await call("create_contact", { firstName: "Annie", email: "ANN.AMES@acme.test" });
    expect(second.possibleDuplicates).toMatchObject([{ id: first.created.id, reason: "Same email address" }]);
    const changed = await call("update_contact", { id: second.created.id, email: "Annie@Acme.test", lastName: "Bell" });
    expect(changed).toMatchObject({ updated: { email: "annie@acme.test" }, possibleDuplicates: [] });

    const company = await call("create_organization", { name: "Acme Ltd", domain: "https://www.Acme.Test/about" });
    expect(company).toMatchObject({ created: { domain: "acme.test" }, possibleDuplicates: [] });
    const twin = await call("create_organization", { name: "ACME Limited" });
    expect(twin.possibleDuplicates).toMatchObject([{ id: company.created.id }]);
    expect((await call("create_organization", { name: "Jo's", domain: "gmail.com" })).error).toBe("invalid_input");
    expect((await call("update_organization", { id: twin.created.id, domain: "not a domain" })).error).toBe("invalid_input");
    expect((await call("update_organization", { id: twin.created.id, domain: null })).updated.domain).toBeNull();
  });

  it("finds what the website finds, the closest first, and says how many there are", async () => {
    const { created: company } = await call("create_organization", { name: "L’Oréal UK" });
    await call("create_contact", { firstName: "Zoë", lastName: "O’Neill", phone: "07700 900123", organizationId: company.id });
    for (let i = 0; i < 21; i++) await call("create_contact", { firstName: "Ann", lastName: `Smithson ${i}` });
    await call("create_contact", { firstName: "Smith" });
    const names = async (query: string) =>
      (await call("find_contact", { query })).contacts.map((c: { firstName: string; lastName: string | null }) => `${c.firstName} ${c.lastName ?? ""}`.trim());
    expect(await names("zoe oneill")).toEqual(["Zoë O’Neill"]);
    expect(await names("07700900123")).toEqual(["Zoë O’Neill"]);
    expect(await names("loreal")).toEqual(["Zoë O’Neill"]);
    expect((await names("smith"))[0]).toBe("Smith");
    expect(await call("find_contact", { query: "smith" })).toMatchObject({ count: 20, total: 22 });
    expect(await call("find_contact", { query: "%" })).toMatchObject({ count: 0, total: 0 });
    expect((await call("find_organization", { query: "l'oreal" })).organizations[0].name).toBe("L’Oréal UK");
    await db.insert(t.deals).values({ workspaceId, name: "Café refit", organizationId: company.id });
    expect((await call("find_deal", { query: "loreal cafe" })).deals).toMatchObject([{ name: "Café refit" }]);
  });

  it("says how many contacts and deals a company has when it gives only some", async () => {
    const { created: company } = await call("create_organization", { name: "Acme" });
    await db.insert(t.contacts).values(Array.from({ length: 52 }, (_, i) => ({ workspaceId, firstName: `P${i}`, organizationId: company.id })));
    const answer = await call("get_organization", { id: company.id });
    expect([answer.contacts.length, answer.contactsTotal, answer.dealsTotal]).toEqual([50, 52, 0]);
    expect(await call("list_contacts", { organizationId: company.id, limit: 10 })).toMatchObject({ count: 10, total: 52 });
  });
});
