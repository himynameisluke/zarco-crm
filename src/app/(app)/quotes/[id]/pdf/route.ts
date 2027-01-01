import type { NextRequest } from "next/server";

import { isUuid } from "@/lib/ids";
import { quotePdfResponse } from "@/lib/quotes/pdf";
import { getQuote, loadQuoteDocument } from "@/lib/quotes/queries";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** The PDF for the team, drafts included. `?inline=1` opens it in the browser. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in to see this.", { status: 401 });
  const { id } = await params;
  const found = isUuid(id) ? await getQuote(workspace.id, id) : null;
  const document = found && (await loadQuoteDocument(id));
  if (!document) return new Response("There is no such quote.", { status: 404 });
  return quotePdfResponse(document, { inline: request.nextUrl.searchParams.get("inline") === "1" });
}
