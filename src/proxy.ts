import { type NextRequest } from "next/server";

import { REQUESTED_PATH_HEADER } from "@/lib/requested-path";
import { contentSecurityPolicy } from "@/lib/csp";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Keeps the sign-in session fresh, and gives each page its content security
 * policy. Pages still check for themselves who is asking.
 */
export async function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const policy = contentSecurityPolicy({
    nonce: Buffer.from(crypto.randomUUID()).toString("base64"),
    path: pathname,
    isDevelopment: process.env.NODE_ENV === "development",
    isHttps: request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https",
  });

  const query = new URLSearchParams(searchParams);
  query.delete("_rsc");
  const response = await updateSession(request, {
    // Next.js reads the nonce from here and puts it on its own scripts.
    "Content-Security-Policy": policy,
    [REQUESTED_PATH_HEADER]: pathname + (query.size > 0 ? `?${query}` : ""),
  });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  // Not for static files, nor for addresses that never have a signed-in person
  // behind them: email tracking, cron, webhooks, MCP and the token endpoints.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|t/|api/|mcp|well-known|\\.well-known|oauth/token|oauth/register|oauth/revoke|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
