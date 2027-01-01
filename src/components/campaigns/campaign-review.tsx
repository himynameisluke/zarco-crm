import Link from "next/link";
import { CalendarClock, FlaskConical, Send } from "lucide-react";

import { sendCampaign, sendTest, unscheduleCampaign } from "@/app/(app)/campaigns/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { ActionButton } from "@/components/marketing/action-button";
import { AudienceSummary, leftOut } from "@/components/marketing/audience-summary";
import { contactName } from "@/lib/crm/names";
import { businessDateTimeInput } from "@/lib/dates/business";
import { mergeSubject } from "@/lib/email/merge";
import { previewMarketingEmail } from "@/lib/email/outbound";
import { formVersion } from "@/lib/forms";
import { formatDateTime } from "@/lib/format";
import { getAudiencePerson, isInAudience, listAudience, mergeDataFor, sourceOf } from "@/lib/marketing/audience";
import { campaignSenderName, getMailbox, reviewCampaign, type Campaign } from "@/lib/marketing/campaigns";
import { isBlocked } from "@/lib/marketing/checks";
import { people } from "@/lib/marketing/figures";
import { MAILBOX_DAILY_LIMIT, MAILBOX_LIMITS } from "@/lib/marketing/pacing";
import type { CurrentWorkspace } from "@/lib/workspace/current";

import { Checklist } from "./checklist";
import { PreviewAs } from "./preview-as";
import { ScheduleForm } from "./schedule-form";

/** A draft or a scheduled campaign: how it will look, who gets it, and what to put right first. */
export async function CampaignReview({
  campaign,
  workspace,
  asContactId,
}: {
  campaign: Campaign;
  workspace: CurrentWorkspace;
  asContactId: string | null;
}) {
  const { list, counts, checks } = await reviewCampaign(campaign, {
    userId: workspace.userId,
    isAdmin: workspace.role !== "member",
  });
  const source = list ? sourceOf(list) : null;
  const [chosen, first, senderName, mailbox] = await Promise.all([
    asContactId ? getAudiencePerson(workspace.id, asContactId) : null,
    source ? listAudience(workspace.id, source, { reach: "ok", limit: 1 }) : null,
    campaignSenderName(campaign),
    getMailbox(workspace.id, campaign.mailboxId),
  ]);
  const person = chosen ?? first?.people[0] ?? null;
  const onList = person && source ? await isInAudience(workspace.id, source, person.id) : false;
  const merge = mergeDataFor(person ?? { firstName: null, lastName: null, title: null, company: null }, senderName);
  const subject = mergeSubject(campaign.subject, merge);
  const html = await previewMarketingEmail({
    workspaceId: workspace.id,
    bodyHtml: campaign.bodyHtml,
    previewText: campaign.previewText,
    merge,
  });
  const blocked = isBlocked(checks);
  const reachable = counts?.reachable ?? 0;
  const version = formVersion(campaign.updatedAt);
  const isScheduled = campaign.status === "scheduled";
  const viaMailbox = campaign.transport === "mailbox";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="order-2 min-w-0 lg:order-1">
        <Section
          title="How it will look"
          className="overflow-visible"
          description={person ? undefined : "Choose a contact to see their copy."}
        >
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-[13px] font-semibold text-ink-2">Shown as the copy for</span>
            <div className="w-full sm:w-72">
              <PreviewAs person={person ? { id: person.id, label: contactName(person) } : null} />
            </div>
          </div>
          {person && source && !onList ? (
            <p className="mb-3 text-[13px] text-ink-3">{contactName(person)} is not on the list, so will not get this.</p>
          ) : null}
          <div className="overflow-hidden rounded-lg border border-line">
            <div className="border-b border-line bg-canvas px-4 py-3">
              <p className="font-semibold [overflow-wrap:anywhere]">{subject || "No subject yet"}</p>
              <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
                {campaign.fromName ? `${campaign.fromName} · ` : ""}
                {campaign.fromEmail || "No From address yet"}
              </p>
              {campaign.previewText ? <p className="text-[13px] text-ink-3">{mergeSubject(campaign.previewText, merge)}</p> : null}
            </div>
            {/* No scripts, and links open outside: it is somebody's HTML, even if it is ours. */}
            <iframe
              title="Preview of the email"
              sandbox="allow-popups"
              srcDoc={html.replace("<head>", '<head><base target="_blank"><style>body{padding:16px}</style>')}
              className="h-[560px] w-full bg-surface"
            />
          </div>
        </Section>
      </div>
      <div className="order-1 grid content-start gap-4 lg:order-2">
        <Section title={isScheduled ? "Scheduled" : "Ready to send?"}>
          <div className="grid gap-4">
            {isScheduled ? (
              <p className="flex items-start gap-2 text-[13.5px]">
                <CalendarClock size={17} className="mt-0.5 shrink-0 text-link" aria-hidden />
                <span>
                  Goes on <strong>{formatDateTime(campaign.scheduledAt)}</strong>, UK time, to whoever is on the list then.
                  If something below stops it, it goes back to being a draft and you are told.
                </span>
              </p>
            ) : null}
            <Checklist checks={checks} />
            <ActionButton action={sendTest.bind(null, campaign.id, person?.id ?? null)} className="btn w-full">
              <FlaskConical size={15} aria-hidden />
              Send a test to yourself
            </ActionButton>
            {blocked ? null : (
              <ConfirmButton
                action={sendCampaign.bind(null, campaign.id, reachable, version)}
                title={`Send to ${people(reachable)}?`}
                description={
                  <>
                    “{subject}” goes out {isScheduled ? "now instead of at its time" : "straight away"}
                    {subject === campaign.subject ? "" : ", each copy with its own person’s details"}. An email that has
                    gone cannot be called back. {counts && leftOut(counts) ? `Left out: ${leftOut(counts)}.` : ""}
                  </>
                }
                confirmLabel={`Send to ${people(reachable)}`}
                tone="primary"
                className={isScheduled ? "btn w-full" : "btn btn-primary w-full"}
              >
                <Send size={15} aria-hidden />
                {isScheduled ? "Send it now" : `Send to ${people(reachable)}`}
              </ConfirmButton>
            )}
            {isScheduled ? (
              <ActionButton action={unscheduleCampaign.bind(null, campaign.id)} className="btn w-full">
                Unschedule
              </ActionButton>
            ) : blocked ? null : (
              <ScheduleForm campaignId={campaign.id} version={version} min={businessDateTimeInput(new Date())} />
            )}
          </div>
        </Section>
        <Section
          title="Who gets it"
          action={list ? <Link href={`/lists/${list.id}`} className="link text-[13px]">{list.name}</Link> : null}
        >
          {counts ? <AudienceSummary counts={counts} /> : <p className="text-[13.5px] text-ink-3">No list is chosen yet.</p>}
        </Section>
        <Section title="Details">
          <Facts
            items={[
              { label: "Sent through", value: viaMailbox ? (mailbox?.email ?? "A mailbox that has gone") : "Resend" },
              { label: "Replies go to", value: campaign.replyTo ?? campaign.fromEmail },
              { label: "Counting", value: countingWords(campaign) },
            ]}
          />
          {viaMailbox ? (
            <p className="mt-3 text-[13px] text-ink-3">
              {MAILBOX_LIMITS}
              {reachable > MAILBOX_DAILY_LIMIT ? ` This one will take about ${Math.ceil(reachable / MAILBOX_DAILY_LIMIT)} days.` : ""}
            </p>
          ) : null}
        </Section>
      </div>
    </div>
  );
}

function countingWords({ trackOpens, trackClicks }: Campaign): string {
  if (trackOpens && trackClicks) return "Opens and clicks";
  return trackOpens ? "Opens" : trackClicks ? "Clicks" : "Nothing";
}
