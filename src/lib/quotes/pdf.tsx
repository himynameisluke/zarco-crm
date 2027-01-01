import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";

import { QuotePdf } from "@/components/quotes/quote-pdf";

import type { QuoteDocument } from "./document";
import { loadPdfFonts } from "./pdf-fonts";

/** The quote as a PDF download. `inline` opens it in the browser instead. */
export async function quotePdfResponse(document: QuoteDocument, { inline }: { inline: boolean }): Promise<Response> {
  await loadPdfFonts();
  const pdf = await renderToBuffer(<QuotePdf document={document} />);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="Quote ${document.number}.pdf"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
