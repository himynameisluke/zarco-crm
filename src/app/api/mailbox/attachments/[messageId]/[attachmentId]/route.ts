import { NextResponse, type NextRequest } from "next/server";

import { openAttachment } from "@/lib/email/attachments";
import { isUuid } from "@/lib/ids";
import { MailboxUnavailable } from "@/lib/microsoft/tokens";
import { GraphError } from "@/lib/microsoft/graph";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** One file from an email, fetched from Microsoft as it is asked for. The CRM keeps no copy. */
export async function GET(
  _: NextRequest,
  { params }: { params: Promise<{ messageId: string; attachmentId: string }> },
) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { messageId, attachmentId } = await params;
  if (!isUuid(messageId)) return new NextResponse("No such file.", { status: 404 });
  try {
    const file = await openAttachment(workspace.id, messageId, attachmentId);
    if (!file) return new NextResponse("No such file.", { status: 404 });
    return new NextResponse(file.body, {
      headers: {
        // Always saved, never opened in the page: it came from outside.
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof GraphError || error instanceof MailboxUnavailable) {
      return new NextResponse(error.message, { status: 502 });
    }
    throw error;
  }
}
