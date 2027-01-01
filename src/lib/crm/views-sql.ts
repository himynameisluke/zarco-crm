import "server-only";
import { eq, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { hasEveryWord, hasPhone, textOf } from "@/lib/search/match";
import { searchTerms } from "@/lib/search/text";

import type { SortDir } from "./views";

// SQL shared by the contacts and companies lists.

/** Ids as one parameter, so a list of thousands stays one short statement. */
export const idArray = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

export const textArray = (values: readonly string[]) =>
  values.length ? sql`array[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::text[]` : sql`'{}'::text[]`;

/** What the search box over a list finds: the same records the command palette does, in the order of the list. */
export function searchFilter(q: string | undefined, columns: SQLWrapper[], phone: PgColumn): SQL | undefined {
  if (!q?.trim()) return undefined;
  const terms = searchTerms(q);
  // Nothing but punctuation, which no name is searched by.
  if (!terms) return sql`false`;
  return sql`(${hasPhone(phone, terms)} or ${hasEveryWord(textOf(...columns), terms)})`;
}

export function ownerFilter(column: PgColumn, owner: string | undefined, userId: string): SQL | undefined {
  if (!owner) return undefined;
  return owner === "none" ? isNull(column) : eq(column, owner === "me" ? userId : owner);
}

/** "none" finds records with nothing in the column. */
export function valueFilter(column: PgColumn, value: string | undefined): SQL | undefined {
  if (!value) return undefined;
  return value === "none" ? isNull(column) : eq(column, value);
}

export function tagFilter(column: PgColumn, tag: string | undefined): SQL | undefined {
  return tag ? sql`${column} @> ${textArray([tag.toLowerCase()])}` : undefined;
}

/** Someone never contacted has also not been contacted for 30 days. */
export function contactedFilter(column: SQLWrapper, value: string | undefined): SQL | undefined {
  switch (value) {
    case "7":
      return sql`${column} >= now() - interval '7 days'`;
    case "30":
      return sql`${column} >= now() - interval '30 days'`;
    case "not30":
      return sql`(${column} is null or ${column} < now() - interval '30 days')`;
    case "not90":
      return sql`(${column} is null or ${column} < now() - interval '90 days')`;
    case "never":
      return sql`${column} is null`;
    default:
      return undefined;
  }
}

/** Blanks go last whichever way the list runs: nobody sorts to see what is missing. */
export const ordered = (expression: SQLWrapper, dir: SortDir): SQL =>
  dir === "asc" ? sql`${expression} asc nulls last` : sql`${expression} desc nulls last`;

/** Alphabetical as people expect it: É next to E, and capitals ignored. */
export const alphabetical = (expression: SQLWrapper): SQL =>
  sql`nullif(trim(${expression}), '') collate "und-x-icu"`;

/** The order of a vocabulary (Lead, Qualified, …), not of its letters. */
export const vocabularyOrder = (column: PgColumn, values: readonly string[]): SQL =>
  sql`array_position(${textArray(values)}, ${column})`;
