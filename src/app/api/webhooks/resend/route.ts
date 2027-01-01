import { NextResponse, type NextRequest } from "next/server";

import { isUuid } from "@/lib/ids";
import { applyResendEvent } from "@/lib/marketing/resend-events";
import { getWebhookSecret } from "@/lib/marketing/resend-settings";
import { isSignedBy } from "@/lib/marketing/webhook-signature";

const MAX_BYTES = 256 * 1024;

/**
 * Resend telling us what became of an email. The address to give it, with the
 * workspace in it, is in Settings → Connections. The signature is the only
 * thing that makes the contents believable, so it is checked first.
 */
export async function POST(request: NextRequest) {
  const workspaceId = request.nextUrl.searchParams.get("workspace");
  const body = await request.text();
  const secret = isUuid(workspaceId) ? await getWebhookSecret(workspaceId) : null;
  const id = request.headers.get("svix-id");
  const signed =
    secret !== null &&
    body.length <= MAX_BYTES &&
    isSignedBy(secret, {
      id,
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature"),
      body,
    });
  if (!signed) return NextResponse.json({ error: "Not signed by Resend" }, { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Not JSON" }, { status: 400 });
  }
  const result = await applyResendEvent(workspaceId as string, id as string, Object(payload));
  return NextResponse.json({ ok: true, result });
}
