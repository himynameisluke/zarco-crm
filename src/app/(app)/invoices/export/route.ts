import type { NextRequest } from "next/server";

import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { balancePence, daysLate } from "@/lib/finance/figures";
import { INVOICE_STATUS } from "@/lib/finance/labels";
import { INVOICE_VIEWS, listInvoices } from "@/lib/finance/queries";
import { isUuid } from "@/lib/ids";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** The list as it is filtered and sorted on the page, without its page breaks. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in first", { status: 401 });
  const param = (key: string) => request.nextUrl.searchParams.get(key)?.trim() || undefined;
  const companyId = param("company");
  const { rows } = await listInvoices(
    workspace.id,
    {
      view: INVOICE_VIEWS.find((v) => v.id === param("view"))?.id ?? "all",
      q: param("q"),
      age: param("age"),
      companyId: isUuid(companyId) ? companyId : undefined,
      sort: param("sort"),
      dir: param("dir"),
    },
    { limit: 50_000, offset: 0 },
  );
  return csvResponse(
    `invoices-${businessDateString()}.csv`,
    ["Invoice", "Customer", "Company", "Status", "Sent", "Due", "Days late", "Currency", "Before VAT", "VAT", "Total", "Paid", "Owed", "Paid on", "PO number"],
    rows.map((i) => [
      i.number,
      i.customerName,
      i.companyName,
      INVOICE_STATUS[i.status].label,
      i.issueDate,
      i.dueDate,
      i.status === "overdue" ? daysLate(i.dueDate) : null,
      i.currency,
      i.subtotalPence / 100,
      i.vatPence / 100,
      i.totalPence / 100,
      i.paidPence / 100,
      balancePence(i) / 100,
      i.paidAt ? businessDateString(i.paidAt) : null,
      i.poNumber,
    ]),
  );
}
