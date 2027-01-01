import "server-only";
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";

import { getBaseUrl, isOurResource, OAUTH_CONSTANTS } from "./config";
import { isAllowedRedirectUri, isRegisteredRedirectUri } from "./redirect-uri";

/** What an assistant puts in the address when it sends somebody here for approval. */
export const AUTHORIZE_PARAMS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "state",
  "resource",
] as const;

export type AuthorizeParams = Partial<Record<(typeof AUTHORIZE_PARAMS)[number], string>>;

export type AuthorizeRequest = {
  client: { id: string; clientName: string };
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  state: string | null;
  resource: string | null;
};

/**
 * `refused` means we do not trust the address to send them back to, so the
 * person sees the reason here. `sendBack` means we do, and the assistant is
 * told what was wrong with its request by going back there (RFC 6749, 4.1.2.1).
 */
export type AuthorizeCheck =
  | { kind: "ok"; request: AuthorizeRequest }
  | { kind: "refused"; reason: string }
  | { kind: "sendBack"; to: string };

export async function checkAuthorizeRequest(params: AuthorizeParams): Promise<AuthorizeCheck> {
  const { client_id: clientId, redirect_uri: redirectUri, code_challenge: codeChallenge } = params;
  const refuse = (reason: string): AuthorizeCheck => ({ kind: "refused", reason });
  if (!isUuid(clientId)) return refuse("The assistant did not say which one it is.");
  const [client] = await db
    .select({ id: oauthClients.id, clientName: oauthClients.clientName, redirectUris: oauthClients.redirectUris })
    .from(oauthClients)
    .where(eq(oauthClients.id, clientId))
    .limit(1);
  if (!client) return refuse("We do not know this assistant. Remove the connection there and add it again.");
  if (!redirectUri || !isRegisteredRedirectUri(redirectUri, client.redirectUris)) {
    return refuse("It asked us to send you back to an address it did not register.");
  }
  if (!isAllowedRedirectUri(redirectUri)) {
    return refuse("It asked us to send you back to a site this CRM does not allow.");
  }

  const state = params.state ?? null;
  const sendBack = (error: string, error_description: string): AuthorizeCheck => ({
    kind: "sendBack",
    to: withParams(redirectUri, { error, error_description, state }),
  });
  if (params.response_type !== "code") {
    return sendBack("unsupported_response_type", "Only response_type=code is supported");
  }
  if (!/^[\w-]{43}$/.test(codeChallenge ?? "") || params.code_challenge_method !== "S256") {
    return sendBack("invalid_request", "PKCE required: code_challenge_method must be S256");
  }
  const scope = params.scope || OAUTH_CONSTANTS.SCOPE;
  if (scope !== OAUTH_CONSTANTS.SCOPE) {
    return sendBack("invalid_scope", `Only scope=${OAUTH_CONSTANTS.SCOPE} is supported`);
  }
  if (!isOurResource(params.resource, await getBaseUrl())) {
    return sendBack("invalid_target", "That resource is not this CRM");
  }
  return {
    kind: "ok",
    request: {
      client: { id: client.id, clientName: client.clientName },
      redirectUri,
      codeChallenge: codeChallenge!,
      scope,
      state,
      resource: params.resource ?? null,
    },
  };
}

/** An address with more in its query. Anything null is left out. */
export function withParams(address: string, params: Record<string, string | null>): string {
  const url = new URL(address);
  for (const [name, value] of Object.entries(params)) {
    if (value !== null) url.searchParams.set(name, value);
  }
  return url.toString();
}
