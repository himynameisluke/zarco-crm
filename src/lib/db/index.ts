import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

type Database = PostgresJsDatabase<typeof schema>;

let cached: Database | undefined;

function createDb(): Database {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }
  // Each serverless instance has its own pool, so keep it small and give idle
  // connections back: the Supabase pooler is shared by every instance. Query
  // timeouts are left to the database role, because the pooler refuses startup
  // parameters it does not know.
  const client = postgres(url, {
    prepare: false,
    max: 5,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    connect_timeout: 10,
    connection: { application_name: "zarco-crm" },
  });
  return drizzle(client, { schema });
}

export const db: Database = new Proxy({} as Database, {
  get(_, prop) {
    if (!cached) cached = createDb();
    return Reflect.get(cached, prop);
  },
});

export { schema };
