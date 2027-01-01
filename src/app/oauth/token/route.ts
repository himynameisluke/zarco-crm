import type { NextRequest } from "next/server";

import { getBaseUrl, isOurResource, OAUTH_CONSTANTS } from "@/lib/oauth/config";
import { readForm } from "@/lib/oauth/form-body";
import { exchangeCode, refreshGrant } from "@/lib/oauth/grants";
import { oauthError, oauthJson, overLimit } from "@/lib/oauth/respond";
import { clientIp } from "@/lib/rate-limit";

/** Where a client swaps a code, or a refresh token, for an hour's access (RFC 6749, 4.1.3 and 6). */
export async function POST(request: NextRequest) {
  const limited = await overLimit(`oauth-token:${clientIp(request.headers)}`, 120, 60);
  if (limited) return limited;

  const form = await readForm(request);
  if (!form) return oauthError("invalid_request", "Send a short application/x-www-form-urlencoded request");

  // RFC 8707: a client may say which server it wants the token for. We only speak for one.
  if (!isOurResource(form.get("resource"), await getBaseUrl())) {
    return oauthError("invalid_target", "Tokens from here only work on this CRM");
  }

  const clientId = form.get("client_id");
  let result;
  if (form.get("grant_type") === "authorization_code") {
    const code = form.get("code");
    const redirectUri = form.get("redirect_uri");
    const codeVerifier = form.get("code_verifier");
    if (!code || !redirectUri || !clientId || !codeVerifier) {
      return oauthError("invalid_request", "code, redirect_uri, client_id, and code_verifier are required");
    }
    result = await exchangeCode({ code, redirectUri, clientId, codeVerifier });
  } else if (form.get("grant_type") === "refresh_token") {
    const refreshToken = form.get("refresh_token");
    if (!refreshToken || !clientId) {
      return oauthError("invalid_request", "refresh_token and client_id are required");
    }
    result = await refreshGrant({ refreshToken, clientId });
  } else {
    return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
  }

  if ("error" in result) return oauthError(result.error, result.description);
  return oauthJson({
    access_token: result.accessToken,
    token_type: "Bearer",
    expires_in: OAUTH_CONSTANTS.ACCESS_TTL_SECONDS,
    refresh_token: result.refreshToken,
    scope: result.scope,
  });
}
