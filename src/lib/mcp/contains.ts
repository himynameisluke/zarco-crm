import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/** Case-insensitive "contains", with % and _ taken literally. */
export const contains = (column: PgColumn | SQL, query: string): SQL =>
  sql`${column} ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`;
