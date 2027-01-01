import type { NextRequest } from "next/server";

import { readForm } from "@/lib/oauth/form-body";
import { revokeByToken } from "@/lib/oauth/grants";
import { oauthError, oauthJson, overLimit } from "@/lib/oauth/respond";
import { clientIp } from "@/lib/rate-limit";

/**
 * A client giving up its access (RFC 7009). The answer is the same whether or
 * not the token was good, so this cannot be used to try tokens out.
 */
export async function POST(request: NextRequest) {
  const limited = await overLimit(`oauth-revoke:${clientIp(request.headers)}`, 60, 60);
  if (limited) return limited;

  const form = await readForm(request);
  const token = form?.get("token");
  if (!form || !token) return oauthError("invalid_request", "token is required");
  await revokeByToken(token, form.get("client_id"));
  return oauthJson({});
}
