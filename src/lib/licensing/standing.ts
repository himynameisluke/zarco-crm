import "server-only";

import { formatTotals } from "@/lib/deals/totals";
import { getInvoiceFigures } from "@/lib/finance/queries";

import { accountsOfCompany } from "./queries";

/** What somebody should know about a company's money before they ring it, in a few words each. Empty when all is well. */
export async function companyWarnings(workspaceId: string, organizationId: string): Promise<string[]> {
  const [{ accounts }, { overdue }] = await Promise.all([
    accountsOfCompany(workspaceId, organizationId),
    getInvoiceFigures(workspaceId, organizationId),
  ]);
  return [
    ...(accounts.some((a) => a.status === "suspended") ? ["Licence suspended"] : []),
    ...(overdue.count > 0 ? [`${formatTotals(overdue.totals)} overdue`] : []),
  ];
}
