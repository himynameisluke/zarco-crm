import { after, type NextRequest } from "next/server";

import { findSendByToken, recordEmailEvent } from "@/lib/email/events";
import { looksAutomated } from "@/lib/email/tracking";

const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** The invisible image in a tracked email. Loading it means the email was opened. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const userAgent = request.headers.get("user-agent");
  // The image goes back at once, and is the same for a token that does not exist.
  after(async () => {
    const send = await findSendByToken(token);
    if (!send?.trackOpens || !send.sentAt) return;
    await recordEmailEvent(send, {
      type: "open",
      userAgent,
      isMachine: looksAutomated(userAgent, send.sentAt, new Date(), "open"),
    });
  });
  return new Response(PIXEL, {
    headers: {
      "content-type": "image/gif",
      "cache-control": "no-store, max-age=0",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
