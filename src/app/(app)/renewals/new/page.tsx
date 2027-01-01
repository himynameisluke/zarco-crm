import type { Metadata } from "next";
import { RefreshCw } from "lucide-react";
import { and, eq } from "drizzle-orm";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { ContractForm } from "@/components/renewals/contract-form";
import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { deals, organizations } from "@/lib/db/schema";
import { isUuid, oneParam } from "@/lib/ids";
import { addMonths } from "@/lib/renewals/dates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { createContract } from "../actions";

export const metadata: Metadata = { title: "New contract" };

/** With `?dealId=`, from "Track as contract" on a won deal, or `?organizationId=`, filled in from that record. */
export default async function NewContractPage({
  searchParams,
}: {
  searchParams: Promise<{ dealId?: string | string[]; organizationId?: string | string[] }>;
}) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const dealId = oneParam(params.dealId);
  const organizationId = oneParam(params.organizationId);

  const [members, deal, company] = await Promise.all([
    getWorkspaceMembers(workspace.id),
    isUuid(dealId)
      ? db
          .select({
            id: deals.id,
            name: deals.name,
            type: deals.type,
            valuePence: deals.valuePence,
            currency: deals.currency,
            ownerId: deals.ownerId,
            companyId: organizations.id,
            companyName: organizations.name,
          })
          .from(deals)
          .leftJoin(organizations, eq(organizations.id, deals.organizationId))
          .where(and(eq(deals.id, dealId), eq(deals.workspaceId, workspace.id)))
          .then(([row]) => row)
      : undefined,
    isUuid(organizationId)
      ? db
          .select({ id: organizations.id, name: organizations.name })
          .from(organizations)
          .where(and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspace.id)))
          .then(([row]) => row)
      : undefined,
  ]);

  const today = businessDateString();
  const organization = deal?.companyId ? { id: deal.companyId, label: deal.companyName! } : company ? { id: company.id, label: company.name } : null;

  return (
    <>
      <Topbar crumbs={[{ icon: RefreshCw, label: "Renewals", href: "/renewals" }, { label: "New contract" }]} />
      <Page width="narrow">
        <ContractForm
          action={createContract}
          defaults={{
            name: deal?.name,
            organization,
            deal: deal ? { id: deal.id, label: deal.name } : null,
            ownerId: deal?.ownerId ?? workspace.userId,
            valuePence: deal?.valuePence,
            currency: deal?.currency,
            // A deal's value is for the whole piece of work or for a year, never for a month.
            billingPeriod: deal && (deal.type === "project" || deal.type === "engagement") ? "one_off" : "annual",
            startDate: today,
            endDate: addMonths(today, 12),
          }}
          members={members}
          submitLabel="Save contract"
          cancelHref={deal ? `/deals/${deal.id}` : "/renewals"}
        />
      </Page>
    </>
  );
}
