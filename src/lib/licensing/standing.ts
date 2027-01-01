import "server-only";

import { getInvoiceFigures } from "@/lib/finance/queries";
import { formatMoney } from "@/lib/format";

import { accountsOfCompany } from "./queries";

/** What somebody should know about a company's money before they ring it, in a few words each. Empty when all is well. */
export async function companyWarnings(workspaceId: string, organizationId: string): Promise<string[]> {
  const [{ accounts }, { overdue, otherCurrencies }] = await Promise.all([
    accountsOfCompany(workspaceId, organizationId),
    getInvoiceFigures(workspaceId, organizationId),
  ]);
  const late = [
    { pence: overdue.pence, currency: "GBP" },
    ...otherCurrencies.map((o) => ({ pence: o.overduePence, currency: o.currency })),
  ].filter((sum) => sum.pence > 0);
  return [
    ...(accounts.some((a) => a.status === "suspended") ? ["Licence suspended"] : []),
    ...(late.length > 0 ? [`${late.map((sum) => formatMoney(sum.pence, sum.currency)).join(" and ")} overdue`] : []),
  ];
}
