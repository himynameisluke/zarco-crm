import type { NextRequest } from "next/server";

import { businessDateString } from "@/lib/dates/business";
import { csvResponse } from "@/lib/csv";
import { getEndedContracts, getRenewals } from "@/lib/renewals/queries";
import { getCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { BILLING_PERIOD_LABELS, contractStatus } from "../schema";

const pounds = (pence: number | null) => (pence == null ? null : pence / 100);

/** The list as it is filtered on the page, without its page breaks. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in first", { status: 401 });
  const params = request.nextUrl.searchParams;
  const q = params.get("q")?.trim();
  const filename = (what: string) => `${what}-${businessDateString()}.csv`;

  if (params.get("view") === "ended") {
    const { rows } = await getEndedContracts(workspace.id, { q, status: params.get("status") ?? undefined }, { limit: 50_000, offset: 0 });
    return csvResponse(
      filename("ended-contracts"),
      ["Contract", "Company", "How it ended", "On", "Start", "End", "Price", "Currency", "Billed"],
      rows.map((r) => [
        r.name,
        r.companyName,
        contractStatus(r).label,
        r.statusChangedAt ? businessDateString(r.statusChangedAt) : null,
        r.startDate,
        r.endDate,
        pounds(r.valuePence),
        r.currency,
        BILLING_PERIOD_LABELS[r.billingPeriod],
      ]),
    );
  }

  const [settings, members] = await Promise.all([getWorkspaceSettings(workspace.id), getWorkspaceMembers(workspace.id)]);
  const type = params.get("type");
  const rows = await getRenewals(workspace.id, settings.renewalNoticeDays, {
    q,
    kind: type === "contract" || type === "licence" ? type : undefined,
    ownerId: params.get("owner") ?? undefined,
  });
  const names = new Map(members.map((m) => [m.id, m.name]));
  return csvResponse(
    filename("renewals"),
    ["Name", "Type", "Company", "Owner", "Ends", "Renews by itself", "Price", "Currency", "Billed", "Counted in recurring revenue, a year"],
    rows.map((r) => {
      // One that was renewed early is still at the price of the term it is in.
      const term = r.running ?? r.contract;
      const period = term?.billingPeriod ?? r.licence?.interval;
      return [
        r.name,
        r.kind === "contract" ? "Contract" : "Licence",
        r.company?.name,
        r.ownerId ? names.get(r.ownerId) : null,
        r.endsOn,
        r.band === "rolling" ? "Yes" : "No",
        pounds(term ? term.valuePence : (r.licence?.pricePence ?? null)),
        r.currency,
        period ? BILLING_PERIOD_LABELS[period] : null,
        pounds(r.countedPence),
      ];
    }),
  );
}
