import { NextResponse } from "next/server";

import { OAUTH_CONSTANTS, getBaseUrl, urls } from "@/lib/oauth/config";

/**
 * Tells assistants where our OAuth endpoints are and what they support
 * (RFC 8414). Served at /.well-known/oauth-authorization-server by a rewrite.
 */
export async function GET() {
  const u = urls(await getBaseUrl());
  return NextResponse.json({
    issuer: u.issuer,
    authorization_endpoint: u.authorizationEndpoint,
    token_endpoint: u.tokenEndpoint,
    registration_endpoint: u.registrationEndpoint,
    revocation_endpoint: u.revocationEndpoint,
    scopes_supported: [OAUTH_CONSTANTS.SCOPE],
    response_types_supported: OAUTH_CONSTANTS.RESPONSE_TYPES,
    grant_types_supported: OAUTH_CONSTANTS.GRANT_TYPES,
    code_challenge_methods_supported: OAUTH_CONSTANTS.CODE_CHALLENGE_METHODS,
    token_endpoint_auth_methods_supported: OAUTH_CONSTANTS.TOKEN_ENDPOINT_AUTH_METHODS,
    revocation_endpoint_auth_methods_supported: OAUTH_CONSTANTS.TOKEN_ENDPOINT_AUTH_METHODS,
  });
}
