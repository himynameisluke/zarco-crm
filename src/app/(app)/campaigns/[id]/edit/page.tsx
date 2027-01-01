import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { CampaignForm } from "@/components/campaigns/campaign-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { campaignFormOptions } from "@/lib/marketing/campaign-form-data";
import { getCampaign } from "@/lib/marketing/campaigns";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Edit campaign" };

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const campaign = await getCampaign(workspace.id, id);
  if (!campaign) notFound();
  // What has gone out cannot be changed, and what is scheduled goes back to a draft first.
  if (campaign.status !== "draft") redirect(`/campaigns/${id}`);
  const options = await campaignFormOptions(workspace.id, workspace.userId, campaign);
  return (
    <>
      <Topbar
        crumbs={[
          { label: "Campaigns", href: "/campaigns" },
          { label: campaign.name, href: `/campaigns/${id}` },
          { label: "Edit" },
        ]}
      />
      <Page width="narrow">
        <CampaignForm
          {...options}
          campaignId={id}
          version={formVersion(campaign.updatedAt)}
          values={{
            name: campaign.name,
            listId: campaign.listId ?? "",
            sender: campaign.transport === "mailbox" ? (campaign.mailboxId ?? "resend") : "resend",
            fromEmail: campaign.transport === "mailbox" ? "" : campaign.fromEmail,
            fromName: campaign.fromName ?? "",
            replyTo: campaign.replyTo ?? "",
            subject: campaign.subject,
            previewText: campaign.previewText ?? "",
            bodyHtml: campaign.bodyHtml,
            trackOpens: campaign.trackOpens,
            trackClicks: campaign.trackClicks,
          }}
        />
      </Page>
    </>
  );
}
