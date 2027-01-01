import type { NextRequest } from "next/server";

import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { readQuoteFilters, readQuoteSort } from "@/lib/quotes/list-params";
import { listQuotes } from "@/lib/quotes/queries";
import { QUOTE_STATUS_LABEL } from "@/lib/quotes/status";
import { getCurrentWorkspace } from "@/lib/workspace/current";

const MAX_ROWS = 50_000;
const pounds = (pence: number) => (pence / 100).toFixed(2);
const day = (date: Date | null) => (date ? businessDateString(date) : null);

/** The list of quotes as a spreadsheet, with the filters and order of the page it was asked for from. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in to see this.", { status: 401 });
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const rows = await listQuotes(workspace.id, readQuoteFilters(params), {
    sort: readQuoteSort(params.sort),
    limit: MAX_ROWS,
  });
  return csvResponse(
    `quotes-${businessDateString()}.csv`,
    [
      "Number",
      "Status",
      "Company",
      "Contact",
      "Deal",
      "Currency",
      "Subtotal",
      "VAT",
      "Total",
      "Valid until",
      "Written",
      "Sent",
      "First opened",
      "Accepted",
      "Declined",
      "Written by",
    ],
    rows.map((q) => [
      q.quoteNumber,
      QUOTE_STATUS_LABEL[q.status],
      q.company,
      q.contact,
      q.deal,
      q.currency,
      pounds(q.subtotalPence),
      pounds(q.totalPence - q.subtotalPence),
      pounds(q.totalPence),
      q.validUntil,
      day(q.createdAt),
      day(q.sentAt),
      day(q.viewedAt),
      day(q.acceptedAt),
      day(q.declinedAt),
      q.owner,
    ]),
  );
}
