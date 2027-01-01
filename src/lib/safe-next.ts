/**
 * The page to open after signing in, from a value anyone can put in a URL.
 * Only paths on this site are allowed. Anything else becomes "/".
 *
 * Browsers read "/\evil.com" and "//evil.com" as another site, and ignore tabs
 * and newlines inside a URL, so a check for a leading "/" is not enough.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 2000) return "/";
  try {
    const base = "https://crm.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return "/";
    const path = url.pathname + url.search + url.hash;
    // Working out "." and ".." can leave two slashes at the front.
    return path.startsWith("//") ? "/" : path;
  } catch {
    return "/";
  }
}
