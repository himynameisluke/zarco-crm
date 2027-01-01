#!/usr/bin/env node
// Applies the pending migrations in drizzle/ and says what it did. It replaces
// `drizzle-kit migrate`, which exits without printing the error when a
// migration fails.
//
//   pnpm db:migrate            reads DATABASE_URL from .env.local
//   DATABASE_URL=… node scripts/migrate.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
const journal = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8"));
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });

const lastApplied = async () => {
  const [row] = await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`;
  if (!row.present) return 0;
  const [last] = await sql`select max(created_at) as at from drizzle.__drizzle_migrations`;
  return Number(last.at ?? 0);
};

try {
  const before = await lastApplied();
  const pending = journal.entries.filter((entry) => entry.when > before);
  if (pending.length === 0) {
    console.log("Database is up to date.");
  } else {
    console.log(`Applying to ${new URL(url).hostname}: ${pending.map((entry) => entry.tag).join(", ")}`);
    await migrate(drizzle(sql), { migrationsFolder: folder });
    console.log(`Applied ${pending.length} migration(s).`);
  }
} catch (error) {
  console.error("Migration failed. Nothing was applied.");
  console.error(error.cause ?? error);
  process.exitCode = 1;
} finally {
  await sql.end();
}
