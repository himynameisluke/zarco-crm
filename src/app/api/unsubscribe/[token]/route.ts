import { NextResponse, type NextRequest } from "next/server";

import { findSendByToken, recordEmailEvent } from "@/lib/email/events";

/** One-click unsubscribe, called by the mail app itself (RFC 8058). */
export async function POST(_: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const send = await findSendByToken((await params).token);
  if (send) {
    await recordEmailEvent(send, { type: "unsubscribed", externalId: `unsubscribe:${send.id}` });
  }
  return NextResponse.json({ ok: true });
}
