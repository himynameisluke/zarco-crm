import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Copy, Pencil, Trash2 } from "lucide-react";

import { deleteCampaign, duplicateCampaign } from "@/app/(app)/campaigns/actions";
import { CampaignReport } from "@/components/campaigns/campaign-report";
import { CampaignReview } from "@/components/campaigns/campaign-review";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Page } from "@/components/kit/page";
import { parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { ActionButton } from "@/components/marketing/action-button";
import { Topbar } from "@/components/nav/topbar";
import { idParam, isUuid, oneParam } from "@/lib/ids";
import { campaignStatus } from "@/lib/marketing/campaign-status";
import { getCampaign } from "@/lib/marketing/campaigns";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

/** Long enough for the first batch to go out after Send is pressed. */
export const maxDuration = 60;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const campaign = await getCampaign(workspace.id, idParam((await params).id));
  return { title: campaign?.name ?? "Campaign" };
}

export default async function CampaignPage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const campaign = await getCampaign(workspace.id, id);
  if (!campaign) notFound();
  const query = await searchParams;
  const status = campaignStatus(campaign.status);
  const isDraft = campaign.status === "draft";
  const hasGone = !isDraft && campaign.status !== "scheduled";
  const isGoing = campaign.status === "sending" || campaign.status === "paused";
  const as = oneParam(query.as);

  return (
    <>
      <Topbar
        crumbs={[{ label: "Campaigns", href: "/campaigns" }, { label: campaign.name }]}
        actions={
          <>
            <Pill tone={status.tone}>{status.label}</Pill>
            {isGoing ? null : (
              <ConfirmButton
                action={deleteCampaign.bind(null, id)}
                title={`Delete ${campaign.name}?`}
                description={
                  hasGone
                    ? "Its report goes. The emails stay on each contact's timeline, and their unsubscribe links go on working. This cannot be undone."
                    : "It has not been sent, and will not be. This cannot be undone."
                }
                confirmLabel="Delete campaign"
                className="btn btn-ghost btn-icon"
                ariaLabel="Delete campaign"
              >
                <Trash2 size={16} aria-hidden />
              </ConfirmButton>
            )}
            <ActionButton action={duplicateCampaign.bind(null, id)}>
              <Copy size={14} aria-hidden />
              <span className="max-sm:sr-only">Duplicate</span>
            </ActionButton>
            {isDraft ? (
              <Link href={`/campaigns/${id}/edit`} className="btn">
                <Pencil size={14} aria-hidden />
                Edit
              </Link>
            ) : null}
          </>
        }
      />
      <Page>
        {hasGone ? (
          <CampaignReport
            campaign={campaign}
            filter={oneParam(query.show)}
            query={oneParam(query.q)?.trim() ?? ""}
            page={parsePage(query.page)}
          />
        ) : (
          <CampaignReview campaign={campaign} workspace={workspace} asContactId={isUuid(as) ? as : null} />
        )}
      </Page>
    </>
  );
}
