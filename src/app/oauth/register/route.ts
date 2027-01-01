import type { NextRequest } from "next/server";
import { z } from "zod";

import { readBody } from "@/lib/body-limit";
import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { OAUTH_CONSTANTS } from "@/lib/oauth/config";
import { isAllowedRedirectUri } from "@/lib/oauth/redirect-uri";
import { oauthError, oauthJson, overLimit } from "@/lib/oauth/respond";
import { clientIp } from "@/lib/rate-limit";

/**
 * Dynamic client registration (RFC 7591). An assistant finds this address in
 * our metadata and registers itself before it asks anybody for access. Nothing
 * it says about itself is checked, which is why the approval page shows where
 * it sends people and not just its name. Clients have no secret: PKCE stands in.
 */
const registrationSchema = z.object({
  redirect_uris: z.array(z.string().max(500)).min(1, "redirect_uris is required").max(5),
  client_name: z.string().max(200).optional(),
});

// Control characters, and the marks that reverse or hide text.
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export async function POST(request: NextRequest) {
  const limited = await overLimit(`oauth-register:${clientIp(request.headers)}`, 20, 60 * 60);
  if (limited) return limited;

  const text = await readBody(request, 16 * 1024);
  if (text === null) return oauthError("invalid_client_metadata", "The request is too large", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return oauthError("invalid_client_metadata", "Request body must be valid JSON");
  }
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    return oauthError("invalid_client_metadata", parsed.error.issues[0]?.message ?? "Invalid request");
  }

  const { redirect_uris } = parsed.data;
  if (!redirect_uris.every((uri) => isAllowedRedirectUri(uri))) {
    return oauthError("invalid_redirect_uri", "This CRM does not send people to one of those addresses");
  }
  const clientName =
    (parsed.data.client_name ?? "").replace(UNPRINTABLE, " ").trim().slice(0, 80) || "Unnamed MCP client";

  const registered = {
    grantTypes: [...OAUTH_CONSTANTS.GRANT_TYPES],
    tokenEndpointAuthMethod: "none",
  };
  const [client] = await db
    .insert(oauthClients)
    .values({ clientName, redirectUris: redirect_uris, ...registered })
    .returning({ id: oauthClients.id, registeredAt: oauthClients.registeredAt });

  return oauthJson(
    {
      client_id: client.id,
      client_id_issued_at: Math.floor(client.registeredAt.getTime() / 1000),
      client_name: clientName,
      redirect_uris,
      grant_types: registered.grantTypes,
      response_types: OAUTH_CONSTANTS.RESPONSE_TYPES,
      token_endpoint_auth_method: registered.tokenEndpointAuthMethod,
    },
    201,
  );
}
