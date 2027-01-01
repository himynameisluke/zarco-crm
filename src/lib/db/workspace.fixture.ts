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

/** Every column of a workspace's rows that has some words in it. For what must not be kept anywhere. */
export async function whereSaid(workspaceId: string, words: string): Promise<string[]> {
  const columns = await db.execute<{ table_name: string; column_name: string }>(sql`
    select c.table_name, c.column_name from information_schema.columns c
    join information_schema.columns w on w.table_schema = c.table_schema and w.table_name = c.table_name and w.column_name = 'workspace_id'
    where c.table_schema = 'public' and c.data_type in ('text', 'jsonb', 'ARRAY')`);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const rows = await db.execute(sql`select 1 from ${sql.identifier(table_name)}
      where workspace_id = ${workspaceId} and ${sql.identifier(column_name)}::text ilike ${`%${words}%`} limit 1`);
    if (rows.length) found.push(`${table_name}.${column_name}`);
  }
  return found.sort();
}
