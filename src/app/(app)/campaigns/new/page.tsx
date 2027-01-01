import type { Metadata } from "next";

import { CampaignForm } from "@/components/campaigns/campaign-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { oneParam } from "@/lib/ids";
import { campaignFormOptions } from "@/lib/marketing/campaign-form-data";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "New campaign" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** `?list=` chooses who it goes to, and `?template=` what it starts with. */
export default async function NewCampaignPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const [options, connection] = await Promise.all([
    campaignFormOptions(workspace.id, workspace.userId, null),
    getResendConnection(workspace.id),
  ]);
  const template = options.templates.find((t) => t.id === oneParam(params.template));
  const list = options.lists.find((l) => l.id === oneParam(params.list));
  return (
    <>
      <Topbar crumbs={[{ label: "Campaigns", href: "/campaigns" }, { label: "New campaign" }]} />
      <Page width="narrow">
        <CampaignForm
          {...options}
          values={{
            name: "",
            listId: list?.id ?? "",
            // Without Resend, a person's own mailbox is the only way there is.
            sender: connection ? "resend" : (options.mailboxes[0]?.id ?? "resend"),
            fromEmail: connection?.fromEmail ?? "",
            fromName: connection?.fromName ?? "",
            replyTo: "",
            subject: template?.subject ?? "",
            previewText: "",
            bodyHtml: template?.bodyHtml ?? "",
            trackOpens: true,
            trackClicks: true,
          }}
        />
      </Page>
    </>
  );
}
