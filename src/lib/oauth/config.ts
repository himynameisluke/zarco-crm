import { headers } from "next/headers";

const DAY = 24 * 60 * 60;

export const OAUTH_CONSTANTS = {
  SCOPE: "mcp",
  CODE_TTL_SECONDS: 10 * 60,
  ACCESS_TTL_SECONDS: 60 * 60,
  /** Each refresh hands out a new one, so this is how long a connection can sit unused. */
  REFRESH_TTL_SECONDS: 60 * DAY,
  /** No access token works for longer than this, whatever its row says. */
  ACCESS_MAX_AGE_SECONDS: 90 * DAY,
  /**
   * A client that never got our answer asks again with the same code or refresh
   * token. Inside this window that is a retry; after it, somebody has a copy.
   */
  RETRY_WINDOW_SECONDS: 10,
  CODE_CHALLENGE_METHODS: ["S256"] as const,
  GRANT_TYPES: ["authorization_code", "refresh_token"] as const,
  RESPONSE_TYPES: ["code"] as const,
  TOKEN_ENDPOINT_AUTH_METHODS: ["none"] as const,
} as const;

/**
 * The address assistants know us by: APP_URL. Without it, whatever host the
 * request came in on, which is right for development and for a deployment that
 * has not been given an address yet.
 */
export async function getBaseUrl(): Promise<string> {
  const configured = process.env.APP_URL;
  if (configured) return new URL(configured).origin;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) throw new Error("Cannot work out our own address: set APP_URL");
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export function urls(baseUrl: string) {
  return {
    issuer: baseUrl,
    resource: `${baseUrl}/mcp`,
    authorizationEndpoint: `${baseUrl}/oauth/authorize`,
    tokenEndpoint: `${baseUrl}/oauth/token`,
    registrationEndpoint: `${baseUrl}/oauth/register`,
    revocationEndpoint: `${baseUrl}/oauth/revoke`,
  };
}

/** True when a client's `resource` (RFC 8707) is this CRM. Leaving it out is allowed. */
export function isOurResource(resource: string | null | undefined, baseUrl: string): boolean {
  if (!resource) return true;
  try {
    const url = new URL(resource);
    if (url.search || url.hash) return false;
    return [baseUrl, urls(baseUrl).resource].includes(url.origin + url.pathname.replace(/\/+$/, ""));
  } catch {
    return false;
  }
}
