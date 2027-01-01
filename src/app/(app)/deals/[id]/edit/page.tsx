import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DealForm } from "@/components/deals/deal-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { getDeal, getDealPeople } from "@/lib/deals/detail";
import { moneyInput } from "@/lib/deals/totals";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Edit deal" };

export default async function EditDealPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const deal = await getDeal(workspace.id, id);
  if (!deal) notFound();
  const [people, members, fields] = await Promise.all([
    getDealPeople(workspace.id, deal),
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "deal"),
  ]);
  const main = people.find((p) => p.main);

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Deals", href: "/deals" },
          { label: deal.name, href: `/deals/${id}` },
          { label: "Edit" },
        ]}
      />
      <Page width="narrow">
        <DealForm
          deal={{ id, version: formVersion(deal.updatedAt) }}
          members={members.map((m) => ({ id: m.id, name: m.name }))}
          fields={fields}
          values={{
            name: deal.name,
            stage: deal.stage,
            type: deal.type,
            value: moneyInput(deal.valuePence),
            currency: deal.currency,
            closeDate: deal.closeDate ?? "",
            expectedCloseDate: deal.expectedCloseDate ?? "",
            lostReason: deal.lostReason,
            company:
              deal.organizationId && deal.organizationName
                ? { id: deal.organizationId, label: deal.organizationName }
                : null,
            contact: main ? { id: main.id, label: main.name } : null,
            ownerId: deal.ownerId,
            leadSource: deal.leadSource ?? "",
            nextStep: deal.nextStep ?? "",
            nextStepDate: deal.nextStepDate ?? "",
            probability: deal.probability === null ? "" : String(deal.probability),
            description: deal.description ?? "",
            tags: deal.tags.join(", "),
            custom: deal.custom,
          }}
        />
      </Page>
    </>
  );
}
