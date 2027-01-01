import type { NextRequest } from "next/server";

import { LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { parseSort, sortDeals } from "@/lib/deals/filters";
import { findDeals } from "@/lib/deals/queries";
import { isClosed } from "@/lib/deals/transition";
import { dealWeight, weightedPence } from "@/lib/deals/weights";
import { getCurrentWorkspace } from "@/lib/workspace/current";

import { DEAL_STAGE_LABELS, DEAL_TYPE_LABELS } from "../schema";

/** The deals table as a spreadsheet: the same filters, in the same order, without pages. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in first", { status: 401 });
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const { deals } = await findDeals(workspace.id, workspace.userId, params);
  const { sort, descending } = parseSort(params);

  return csvResponse(
    `deals-${businessDateString()}.csv`,
    [
      "Deal", "Company", "Contact", "Stage", "Type", "Value", "Currency", "Chance %", "Weighted value", "Owner",
      "Expected close", "Closed", "Next step", "Next step date", "Source", "Reason lost", "Tags", "Added", "Last activity",
    ],
    sortDeals(deals, sort, descending).map((d) => [
      d.name,
      d.organizationName,
      d.contactName,
      DEAL_STAGE_LABELS[d.stage],
      DEAL_TYPE_LABELS[d.type],
      d.valuePence === null ? null : d.valuePence / 100,
      d.currency,
      Math.round(dealWeight(d) * 100),
      d.valuePence === null ? null : weightedPence(d) / 100,
      d.ownerName,
      isClosed(d.stage) ? null : d.closeDate,
      isClosed(d.stage) ? d.closeDate : null,
      d.nextStep,
      d.nextStepDate,
      d.leadSource ? term(LEAD_SOURCES, d.leadSource).label : null,
      d.lostReason,
      d.tags.join(", "),
      businessDateString(d.createdAt),
      businessDateString(d.lastTouchAt),
    ]),
  );
}
