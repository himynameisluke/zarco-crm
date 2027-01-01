import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import { db } from ".";
import * as t from "./schema";

// For tests of what Postgres ends up with. Each makes a workspace of its own
// and leaves the rest alone. They are skipped unless they are given a database:
//
//   TEST_DATABASE_URL=postgresql://… pnpm test
export const testDatabase = process.env.TEST_DATABASE_URL;
if (testDatabase) process.env.DATABASE_URL = testDatabase;

export type TestWorkspace = { id: string; userId: string; colleagueId: string };

export const one = async <T>(query: Promise<T[]>): Promise<T> => (await query)[0];

/** A new workspace with two people in it. */
export async function testWorkspace(): Promise<TestWorkspace> {
  const [userId, colleagueId] = [randomUUID(), randomUUID()];
  for (const id of [userId, colleagueId]) {
    await db.execute(sql`insert into auth.users (id, email) values (${id}, ${`${id}@zarco.test`})`);
  }
  const workspace = await one(db.insert(t.workspaces).values({ name: "Test", slug: `test-${userId}`, ownerId: userId }).returning());
  await db
    .insert(t.workspaceMembers)
    .values([
      { workspaceId: workspace.id, userId, role: "owner" },
      { workspaceId: workspace.id, userId: colleagueId, role: "member" },
    ])
    .onConflictDoNothing();
  return { id: workspace.id, userId, colleagueId };
}
