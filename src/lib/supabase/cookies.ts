import type { CookieOptions } from "@supabase/ssr";

/**
 * The session cookie holds the tokens themselves, so scripts on the page must
 * not be able to read it. Nothing in the browser needs to: every call to
 * Supabase is made from the server.
 */
export const sessionCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
};
