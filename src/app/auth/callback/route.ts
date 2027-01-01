import { NextResponse, type NextRequest } from "next/server";

import { startRecovery } from "@/lib/recovery";
import { safeNextPath } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

/**
 * Where the link in a "reset your password" email lands, by way of Supabase.
 * The code in it only works in the browser that asked for the link, which
 * holds the other half in a cookie.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"));
  const supabase = await createClient();
  const { data } = await supabase.auth.exchangeCodeForSession(searchParams.get("code") ?? "");
  if (!data.user) return go(request, "/forgot?error=link");
  if (next === "/reset") await startRecovery(data.user.id);
  return go(request, next);
}

/** Back to the host the link was opened on, where the cookies just set belong. */
function go(request: NextRequest, path: string) {
  return NextResponse.redirect(new URL(path, request.nextUrl.origin));
}
