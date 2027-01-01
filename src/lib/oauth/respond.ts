import { NextResponse } from "next/server";

import { rateLimit } from "@/lib/rate-limit";

// Answers that hold tokens, or say why there are none, must never be cached.
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

export const oauthJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export const oauthError = (error: string, description: string, status = 400) =>
  oauthJson({ error, error_description: description }, status);

/** A 429 if `key` is over its limit, otherwise nothing. */
export async function overLimit(key: string, limit: number, windowSeconds: number): Promise<NextResponse | null> {
  const { ok, retryAfter } = await rateLimit(key, { limit, windowSeconds });
  if (ok) return null;
  return NextResponse.json(
    { error: "temporarily_unavailable", error_description: "Too many requests" },
    { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfter) } },
  );
}
