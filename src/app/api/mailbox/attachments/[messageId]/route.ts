import { NextResponse, type NextRequest } from "next/server";

import { listAttachments } from "@/lib/email/attachments";
import { isUuid } from "@/lib/ids";
import { GraphError } from "@/lib/microsoft/graph";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** The names of the files that came with an email, asked for when it is opened. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { messageId } = await params;
  const notFound = () => NextResponse.json({ error: "No such email." }, { status: 404 });
  if (!isUuid(messageId)) return notFound();
  try {
    const files = await listAttachments(workspace.id, messageId);
    if (!files) return notFound();
    return NextResponse.json({ files }, { headers: { "cache-control": "private, max-age=300" } });
  } catch (error) {
    if (error instanceof GraphError || error instanceof MailboxUnavailable) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    throw error;
  }
}
