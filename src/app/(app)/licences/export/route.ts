import type { NextRequest } from "next/server";

import { planNames } from "@/components/licensing/account-parts";
import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { ACCOUNT_STATUSES, productLabel } from "@/lib/licensing/labels";
import { listAccounts } from "@/lib/licensing/queries";
import { lastSeen } from "@/lib/licensing/rules";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** The list as it is filtered on the page, without its page breaks. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return new Response("Sign in first", { status: 401 });
  const param = (key: string) => request.nextUrl.searchParams.get(key)?.trim() || undefined;
  const { rows } = await listAccounts(
    workspace.id,
    { q: param("q"), status: param("status"), usage: param("usage"), link: param("link"), sort: param("sort") },
    { limit: 50_000, offset: 0 },
  );
  const day = (at: Date | null) => (at ? businessDateString(at) : null);
  return csvResponse(
    `licences-${businessDateString()}.csv`,
    ["Account", "Company", "State", "Plan", "Usage", "A year (£)", "Renews", "Last seen", "Billing email"],
    rows.map(({ account, company }) => [
      account.name,
      company?.name,
      account.removedAt ? "Gone from the portal" : ACCOUNT_STATUSES.find((s) => s.value === account.status)?.label,
      planNames(account),
      account.products.map((p) => `${productLabel(p.product)} ${p.used} of ${p.limit}`).join("; "),
      account.arrPence / 100,
      day(account.renewsAt),
      day(lastSeen(account)),
      account.billingEmail,
    ]),
  );
}
