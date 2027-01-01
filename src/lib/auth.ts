import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { REQUESTED_PATH_HEADER } from "@/lib/requested-path";
import { safeNextPath } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in user, or null. Cached for the length of one request, so the
 * layout, the page and everything they call share a single round trip to
 * Supabase Auth. Use this instead of calling supabase.auth.getUser() yourself.
 */
export const getSessionUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

/** The signed-in user. Sends anyone else to the login page, which brings them back here. */
export async function requireUser() {
  const user = await getSessionUser();
  if (user) return user;
  const next = safeNextPath((await headers()).get(REQUESTED_PATH_HEADER));
  redirect(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
}
