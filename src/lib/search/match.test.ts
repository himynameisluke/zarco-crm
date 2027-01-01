import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db } from "@/lib/db";

import { hasEveryWord, hasPhone, matchRank, textOf } from "./match";
import { rankText, searchTerms } from "./text";

// Runs against a real database, as merge-run.test.ts does: the patterns are for Postgres.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

const NAMES = [
  "Solent", "SOLENT.", "Solent Marine", "Solentia", "Old Solent", "Resolent Ltd", "L’Oréal UK", "L'Oreal", "Zoë O'Neill", "Zoe\u0308 Brown",
  "J.P. Morgan", "Morgan JP", "100% & more_", "Łukasz Żak", "東京 Ltd",
];

describe.skipIf(!url)("matching in the database", () => {
  it.each(["solent", "loreal uk", "L’OREAL", "zoe", "oneill zoe", "jp morgan", "morgan", "100%", "&", "zak", "東京", "nothing"])(
    "ranks names for %s as it does in memory",
    async (typed) => {
      const terms = searchTerms(typed)!;
      const title = sql`n.title`;
      const rows = (await db.execute(sql`
        select n.title, ${hasEveryWord(title, terms)} as found, ${matchRank(title, terms)} as rank
        from (values ${sql.join(NAMES.map((name) => sql`(${name}::text)`), sql`, `)}) n(title)`)) as unknown as Array<{ title: string; found: boolean; rank: number }>;
      expect(rows.map((r) => [r.title, r.found ? r.rank : null])).toEqual(NAMES.map((name) => [name, rankText(typed, name)]));
    },
  );

  it("does not find two words in two columns as one, and reads a phone number however it is spaced", async () => {
    const find = async (typed: string) => {
      const terms = searchTerms(typed)!;
      const [row] = (await db.execute(sql`
        select ${hasEveryWord(textOf(sql`'Ann'::text`, sql`'Ames'::text`), terms)} as words, ${hasPhone(sql`'+44 (0)1708 555-123'::text`, terms)} as phone`)) as unknown as Array<{ words: boolean; phone: boolean }>;
      return [row.words, row.phone];
    };
    expect(await find("ann ames")).toEqual([true, false]);
    expect(await find("annames")).toEqual([false, false]);
    expect(await find("555 123")).toEqual([false, true]);
  });
});
