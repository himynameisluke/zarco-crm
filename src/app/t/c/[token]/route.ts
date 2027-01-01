import { after, NextResponse, type NextRequest } from "next/server";

import { findSendByToken, recordEmailEvent } from "@/lib/email/events";
import { isValidClick, looksAutomated } from "@/lib/email/tracking";

/** A link in a tracked email: counts the click and sends the person on. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const target = request.nextUrl.searchParams.get("u") ?? "";
  const signature = request.nextUrl.searchParams.get("s") ?? "";
  if (!isValidClick(token, target, signature)) {
    return new NextResponse("This link is not valid.", { status: 404 });
  }
  const userAgent = request.headers.get("user-agent");
  after(async () => {
    const send = await findSendByToken(token);
    if (!send) return;
    await recordEmailEvent(send, {
      type: "click",
      url: target,
      userAgent,
      isMachine: looksAutomated(userAgent, send.sentAt),
    });
  });
  return NextResponse.redirect(target, { status: 302, headers: { "cache-control": "no-store" } });
}
