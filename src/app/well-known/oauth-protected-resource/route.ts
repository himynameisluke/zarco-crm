import { NextResponse } from "next/server";

import { OAUTH_CONSTANTS, getBaseUrl, urls } from "@/lib/oauth/config";

/**
 * Tells assistants who gives out tokens for /mcp (RFC 9728). Served at
 * /.well-known/oauth-protected-resource by a rewrite.
 */
export async function GET() {
  const u = urls(await getBaseUrl());
  return NextResponse.json({
    resource: u.resource,
    authorization_servers: [u.issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: [OAUTH_CONSTANTS.SCOPE],
  });
}
