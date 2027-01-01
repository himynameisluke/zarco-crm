import { NextResponse } from "next/server";

import { syncStamp } from "@/lib/email/mailboxes";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** Changes whenever a sync brings something in or finishes, so an open page knows to reload its list. */
export async function GET() {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  return NextResponse.json({ stamp: await syncStamp(workspace.id) }, { headers: { "cache-control": "no-store" } });
}
