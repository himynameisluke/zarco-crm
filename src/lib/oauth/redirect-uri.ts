// A code is sent to the redirect address, so whoever controls that address gets
// into the CRM. Anyone can register a client, under any name; what they cannot
// do is have the code sent anywhere but here.

const WEB_HOSTS = ["claude.ai", "claude.com"];
/** Desktop and command-line clients listen on the person's own machine. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1"];

/** The https hosts a code may be sent to. OAUTH_EXTRA_REDIRECT_HOSTS adds to them, comma-separated. */
export function allowedWebHosts(extra = process.env.OAUTH_EXTRA_REDIRECT_HOSTS ?? ""): string[] {
  const more = extra
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return [...WEB_HOSTS, ...more];
}

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

const isLoopback = (url: URL) => url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);

export function isAllowedRedirectUri(uri: string, webHosts = allowedWebHosts()): boolean {
  const url = parse(uri);
  if (!url || uri.length > 500) return false;
  // "https://claude.ai@evil.example" goes to evil.example, and only looks like the other.
  if (url.username || url.password || url.hash) return false;
  if (isLoopback(url)) return true;
  return url.protocol === "https:" && url.port === "" && webHosts.includes(url.hostname);
}

/**
 * Whether the client registered this address. They have to be the same, except
 * that a program on the person's own machine may pick a free port each time
 * (RFC 8252, 7.3).
 */
export function isRegisteredRedirectUri(uri: string, registered: string[]): boolean {
  if (registered.includes(uri)) return true;
  const url = parse(uri);
  if (!url || !isLoopback(url)) return false;
  return registered.some((r) => {
    const known = parse(r);
    if (!known || !isLoopback(known)) return false;
    return known.hostname === url.hostname && known.pathname === url.pathname && known.search === url.search;
  });
}

/** Where a code goes, in words: the host, or the person's own computer. */
export function redirectTarget(uri: string): { host: string; isThisComputer: boolean } {
  const url = parse(uri);
  if (!url) return { host: uri, isThisComputer: false };
  return { host: url.host, isThisComputer: isLoopback(url) };
}
