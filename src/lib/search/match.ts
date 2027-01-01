import "server-only";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

import { RANK, type SearchTerms } from "./text";

// The one way of telling whether a record matches what was typed, and how
// well: for the command palette, the lists, the pickers and the assistant.

const has = (column: SQLWrapper, pattern: string) => sql`${column} ~* ${pattern}`;

/** True when every word is somewhere in the column. */
export const hasEveryWord = (column: SQLWrapper, { words }: SearchTerms): SQL =>
  sql`(${sql.join(words.map((word) => has(column, word)), sql` and `)})`;

/** Several columns to look through as one. No word has a line break in it, so none matches across two. */
export const textOf = (...columns: SQLWrapper[]): SQL => sql`concat_ws(E'\n', ${sql.join(columns, sql`, `)})`;

/** True when what was typed is a phone number and this one has it, however either is spaced. */
export const hasPhone = (column: SQLWrapper, { phone }: SearchTerms): SQL =>
  phone ? sql`strpos(regexp_replace(${column}, '\\D', '', 'g'), ${phone}) > 0` : sql`false`;

/**
 * A number from RANK: sort by it, and the record that is called what was typed
 * comes first. `exact` are other things only one record has, such as an address.
 */
export const matchRank = (title: SQLWrapper, terms: SearchTerms, ...exact: SQLWrapper[]): SQL => {
  const { phrase } = terms;
  const whole = [title, ...exact].map((column) => has(column, `^\\W*${phrase}\\W*$`));
  return sql`case
        when ${sql.join(whole, sql` or `)} then ${sql.raw(String(RANK.exact))}
        when ${has(title, `^\\W*${phrase}(?!\\w)`)} then ${sql.raw(String(RANK.firstWords))}
        when ${has(title, `^\\W*${phrase}`)} then ${sql.raw(String(RANK.start))}
        when ${has(title, `(?<!\\w)${phrase}`)} then ${sql.raw(String(RANK.laterWord))}
        when ${has(title, phrase)} then ${sql.raw(String(RANK.inside))}
        when ${hasEveryWord(title, terms)} then ${sql.raw(String(RANK.everyWord))}
        else ${sql.raw(String(RANK.elsewhere))} end`;
};
