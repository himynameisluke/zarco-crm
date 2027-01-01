import "server-only";
import { eq, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";

/**
 * Counts one hit against `key` and says whether it is within the limit.
 * Counters live in Postgres, because serverless instances share no memory.
 * If the counter cannot be read the hit is allowed: a limiter must not take
 * the page down with it.
 */
export async function rateLimit(
  key: string,
  { limit, windowSeconds }: { limit: number; windowSeconds: number },
): Promise<{ ok: boolean; retryAfter: number }> {
  try {
    const [row] = await db.execute<{ count: number; retry_after: number }>(sql`
      insert into rate_limits (key, count, reset_at)
      values (${key}, 1, now() + make_interval(secs => ${windowSeconds}))
      on conflict (key) do update set
        count = case when rate_limits.reset_at < now() then 1 else rate_limits.count + 1 end,
        reset_at = case when rate_limits.reset_at < now()
          then now() + make_interval(secs => ${windowSeconds}) else rate_limits.reset_at end
      returning count, ceil(extract(epoch from reset_at - now()))::int as retry_after
    `);
    return { ok: !row || row.count <= limit, retryAfter: Math.max(1, row?.retry_after ?? 1) };
  } catch (error) {
    console.error("rate limit check failed", error);
    return { ok: true, retryAfter: 0 };
  }
}

/** The caller's address, for a rate-limit key. */
export function clientIp(headers: Headers): string {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/** Starts a key again from nothing, such as the failed sign-ins of somebody who then got it right. */
export async function clearRateLimit(key: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}

/** Counters whose window is over mean nothing, and there is one for every address that ever called. */
export async function deleteOldRateLimits(): Promise<number> {
  const gone = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, new Date()))
    .returning({ key: rateLimits.key });
  return gone.length;
}
