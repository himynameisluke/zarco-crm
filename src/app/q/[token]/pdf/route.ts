import type { NextRequest } from "next/server";

import { isUuid } from "@/lib/ids";
import { quotePdfResponse } from "@/lib/quotes/pdf";
import { findPublicQuote, loadQuoteDocument } from "@/lib/quotes/queries";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/** The client's PDF. Like their page, it needs nothing but the token, and a draft is not there. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  // Drawing a PDF is the most work a stranger can ask us to do.
  const { ok, retryAfter } = await rateLimit(`quote-pdf:${clientIp(request.headers)}`, {
    limit: 30,
    windowSeconds: 300,
  });
  if (!ok) {
    return new Response("Too many downloads. Wait a few minutes, then try again.", {
      status: 429,
      headers: { "Retry-After": String(retryAfter) },
    });
  }
  const { token } = await params;
  const found = isUuid(token) ? await findPublicQuote(token) : null;
  const document = found && (await loadQuoteDocument(found.quote.id));
  if (!document) return new Response("This quote is not available.", { status: 404 });
  return quotePdfResponse(document, { inline: request.nextUrl.searchParams.get("inline") === "1" });
}
