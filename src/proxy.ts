import { type NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

/** Keeps the sign-in session fresh. Pages still check for themselves who is asking. */
export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  // Not for static files, nor for addresses that never have a signed-in person
  // behind them: email tracking, cron, webhooks, MCP and the token endpoints.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|t/|api/|mcp|well-known|\\.well-known|oauth/token|oauth/register|oauth/revoke|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
