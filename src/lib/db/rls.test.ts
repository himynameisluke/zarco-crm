import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Migration 0009 turned row security on for every table that existed then. A
// table added later without it can be read through Supabase's REST API if the
// grants ever come back, so each new one must turn it on for itself.
it("every table added after migration 0009 has row-level security", () => {
  const later = readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql") && f > "0009_z")
    .map((f) => readFileSync(`drizzle/${f}`, "utf8"))
    .join("\n");
  const created = [...later.matchAll(/CREATE TABLE(?: IF NOT EXISTS)? "(\w+)"/g)].map((m) => m[1]);
  const secured = new Set(
    [...later.matchAll(/ALTER TABLE (?:public\.)?"?(\w+)"? ENABLE ROW LEVEL SECURITY/gi)].map((m) => m[1]),
  );
  expect(created.filter((t) => !secured.has(t))).toEqual([]);
});
