import Link from "next/link";
import { ListPlus, Pause, Play, RotateCcw } from "lucide-react";

import {
  listFromClicks,
  pauseCampaign,
  resumeCampaign,
  retryFailedSends,
  stopCampaign,
} from "@/app/(app)/campaigns/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Section, TableWrap } from "@/components/kit/page";
import { Pagination } from "@/components/kit/pagination";
import { Pill, type Tone } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { ActionButton } from "@/components/marketing/action-button";
import { contactName } from "@/lib/crm/names";
import { isUnconfirmed } from "@/lib/email/outcome";
import { formatDateTime } from "@/lib/format";
import { getList } from "@/lib/marketing/audience";
import {
  campaignCounts,
  campaignRecipients,
  clickedLinks,
  countRetryable,
  getMailbox,
  lastProblem,
  RECIPIENT_FILTERS,
  type Campaign,
} from "@/lib/marketing/campaigns";
import { deliveredCount, people, percent, plural, type SendCounts } from "@/lib/marketing/figures";
import { MAILBOX_LIMITS } from "@/lib/marketing/pacing";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import { withQuery } from "@/lib/marketing/url";

import { KeepFresh } from "./keep-fresh";

const PAGE_SIZE = 50;
const NO_SENDS: SendCounts = {
  total: 0, waiting: 0, notSent: 0, sent: 0, unconfirmed: 0, arrived: 0, opened: 0, clicked: 0, replied: 0, bounced: 0, optedOut: 0,
};

/** A campaign that is going out, or has gone: how far it is, and what people did. */
export async function CampaignReport({
  campaign,
  filter,
  query,
  page,
}: {
  campaign: Campaign;
  filter?: string;
  query: string;
  page: number;
}) {
  const [figures, links, recipients, connection, list, mailbox, problem, retryable] = await Promise.all([
    campaignCounts([campaign.id]),
    clickedLinks(campaign.id),
    campaignRecipients(campaign.id, { filter, query, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    getResendConnection(campaign.workspaceId),
    campaign.listId ? getList(campaign.workspaceId, campaign.listId) : null,
    getMailbox(campaign.workspaceId, campaign.mailboxId),
    lastProblem(campaign.id),
    countRetryable(campaign.id),
  ]);
  const counts = figures.get(campaign.id) ?? NO_SENDS;
  const delivered = deliveredCount(counts, campaign.transport, Boolean(connection?.hasWebhook));
  const unknown = delivered.value === null;
  const ofDelivered = (n: number) => `${percent(n, delivered.of)} of ${delivered.word}`;
  const path = `/campaigns/${campaign.id}`;
  const show = (value: string) => `${withQuery(path, { show: value })}#people`;

  return (
    <div className="grid gap-4">
      <Progress campaign={campaign} counts={counts} problem={problem} />
      <StatStrip
        stats={[
          { label: "Sent", value: counts.sent.toLocaleString("en-GB"), hint: sentHint(counts), href: counts.unconfirmed > 0 ? show("not_confirmed") : undefined },
          {
            label: "Delivered",
            value: delivered.value?.toLocaleString("en-GB") ?? <span className="text-ink-4">–</span>,
            hint: unknown
              ? "Not known until Resend’s reports are set up"
              : delivered.isEstimate
                ? "Sent, and did not bounce"
                : `${percent(delivered.of, counts.sent)} of sent`,
            href: unknown ? "/settings/integrations" : undefined,
          },
          { label: "Opened", value: counts.opened.toLocaleString("en-GB"), hint: campaign.trackOpens ? ofDelivered(counts.opened) : "Not counted", href: show("opened") },
          { label: "Clicked", value: counts.clicked.toLocaleString("en-GB"), hint: campaign.trackClicks ? ofDelivered(counts.clicked) : "Not counted", href: show("clicked") },
          { label: "Replied", value: counts.replied.toLocaleString("en-GB"), hint: ofDelivered(counts.replied), href: show("replied") },
          unknown && counts.bounced === 0
            ? { label: "Bounced", value: <span className="text-ink-4">–</span>, hint: "Not known either" }
            : { label: "Bounced", value: counts.bounced.toLocaleString("en-GB"), hint: `${percent(counts.bounced, counts.sent)} of sent`, href: show("bounced") },
          { label: "Opted out", value: counts.optedOut.toLocaleString("en-GB"), hint: ofDelivered(counts.optedOut), href: show("opted_out") },
        ]}
      />
      <p className="text-[13px] text-ink-3">
        Opens are an estimate. Some mail apps hide them, and some open every email by themselves. Clicks and replies are
        the better guide.
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Section
          title="Links people clicked"
          flush={links.length > 0}
          className="self-start"
          action={
            counts.clicked > 0 ? (
              <ActionButton action={listFromClicks.bind(null, campaign.id)} className="btn btn-sm">
                <ListPlus size={14} aria-hidden />
                Make a list of them
              </ActionButton>
            ) : null
          }
        >
          {links.length === 0 ? (
            <p className="text-[13.5px] text-ink-3">
              {campaign.trackClicks ? "Nobody has clicked a link yet." : "Clicks were not counted for this campaign."}
            </p>
          ) : (
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Link</th>
                    <th className="text-right">People</th>
                    <th className="text-right">Clicks</th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((l) => (
                    <tr key={l.url}>
                      <td className="max-w-96 truncate">
                        <a href={l.url} target="_blank" rel="noopener noreferrer" className="link" title={l.url}>
                          {l.url.replace(/^https?:\/\//, "")}
                        </a>
                      </td>
                      <td className="t-num text-right">{l.people.toLocaleString("en-GB")}</td>
                      <td className="t-num text-right">{l.clicks.toLocaleString("en-GB")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Section>
        <Section title="Details" className="self-start">
          <Facts
            items={[
              { label: "Subject", value: campaign.subject },
              { label: "List", value: list ? <Link href={`/lists/${list.id}`} className="link">{list.name}</Link> : "Deleted since" },
              { label: "From", value: [campaign.fromName, campaign.fromEmail].filter(Boolean).join(" · ") },
              { label: "Through", value: campaign.transport === "mailbox" ? (mailbox?.email ?? "A mailbox that has gone") : "Resend" },
              { label: "Finished", value: campaign.sentAt ? formatDateTime(campaign.sentAt) : null },
            ]}
          />
          {retryable > 0 && campaign.status === "sent" ? (
            <div className="mt-4 grid gap-2 border-t border-line-soft pt-3 text-[13.5px]">
              <p>{plural(retryable, "email")} could not be sent and can be tried again.</p>
              <ActionButton action={retryFailedSends.bind(null, campaign.id)} className="btn justify-self-start">
                <RotateCcw size={14} aria-hidden />
                Try again
              </ActionButton>
            </div>
          ) : null}
        </Section>
      </div>
      <Section id="people" title="People" flush>
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          <SearchFilter placeholder="Search people" />
          <SelectFilter param="show" label="What they did" anyLabel="Everyone" options={RECIPIENT_FILTERS.map(({ value, label }) => ({ value, label }))} />
        </div>
        {recipients.rows.length === 0 ? (
          <EmptyState title="Nobody here matches" description="Change the search or the filter." />
        ) : (
          <TableWrap>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="hidden md:table-cell">Company</th>
                  <th>What happened</th>
                  <th className="text-right">Opens</th>
                  <th className="text-right">Clicks</th>
                  <th className="hidden text-right md:table-cell">Latest</th>
                </tr>
              </thead>
              <tbody>
                {recipients.rows.map((r) => {
                  const outcome = outcomeOf(r);
                  return (
                    <tr key={r.id}>
                      <td>
                        {r.contactId ? (
                          <Link href={`/contacts/${r.contactId}`} className="font-semibold hover:underline">
                            {contactName({ ...r, email: r.toEmail })}
                          </Link>
                        ) : (
                          <span>{r.toEmail} <span className="text-ink-3">(contact deleted)</span></span>
                        )}
                        {r.contactId ? <p className="text-[13px] text-ink-3">{r.toEmail}</p> : null}
                      </td>
                      <td className="hidden md:table-cell">{r.company}</td>
                      <td>
                        <Pill tone={outcome.tone}>{outcome.label}</Pill>
                        {r.failureReason && (r.status === "failed" || r.bouncedAt || r.status === "queued" || isUnconfirmed(r)) ? (
                          <p className="mt-1 max-w-72 text-[12.5px] text-ink-3">{r.failureReason}</p>
                        ) : null}
                      </td>
                      <td className="t-num text-right">{r.openCount || ""}</td>
                      <td className="t-num text-right">{r.clickCount || ""}</td>
                      <td className="hidden text-right whitespace-nowrap text-ink-3 md:table-cell">{formatDateTime(r.latestAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <div className="px-3">
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={recipients.total}
            noun={recipients.total === 1 ? "person" : "people"}
            hrefFor={(p) => withQuery(path, { q: query, show: filter, page: p })}
          />
        </div>
      </Section>
    </div>
  );
}

/** What to know beside the number that went: those that did not, those nobody is sure of, or how many it was for. */
function sentHint({ notSent, unconfirmed, total }: SendCounts): string {
  const notes = [
    notSent > 0 && `${notSent.toLocaleString("en-GB")} not sent`,
    unconfirmed > 0 && `${unconfirmed.toLocaleString("en-GB")} not confirmed`,
  ].filter(Boolean);
  return notes.length > 0 ? notes.join(", ") : `of ${total.toLocaleString("en-GB")}`;
}

type Row = Awaited<ReturnType<typeof campaignRecipients>>["rows"][number];

/** The one word that matters most about what became of an email. */
function outcomeOf(r: Row): { label: string; tone: Tone } {
  if (r.status === "queued") return { label: "Waiting", tone: "neutral" };
  if (r.status === "failed") return { label: "Not sent", tone: "crit" };
  if (isUnconfirmed(r)) return { label: "Not confirmed", tone: "warn" };
  if (r.unsubscribedAt) return { label: "Opted out", tone: "warn" };
  if (r.bouncedAt) return { label: "Bounced", tone: "crit" };
  if (r.repliedAt) return { label: "Replied", tone: "ok" };
  if (r.clickCount > 0) return { label: "Clicked", tone: "ok" };
  if (r.openCount > 0) return { label: "Opened", tone: "info" };
  return r.status === "delivered" ? { label: "Delivered", tone: "neutral" } : { label: "Sent", tone: "neutral" };
}

/** While it is going out, and when it has stopped short. */
function Progress({ campaign, counts, problem }: { campaign: Campaign; counts: SendCounts; problem: string | null }) {
  const { status } = campaign;
  if (status === "sent") return null;
  if (status === "cancelled") {
    return (
      <p className="rounded-lg bg-sunken px-4 py-3">
        Cancelled part-way. {people(counts.sent)} got it, and {people(counts.notSent)} did not.
      </p>
    );
  }
  const done = counts.total - counts.waiting;
  const isPaused = status === "paused";
  return (
    <section aria-label="Progress" className="card p-4">
      {isPaused ? null : <KeepFresh seconds={campaign.transport === "mailbox" ? 15 : 4} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite">
          <p className="text-[15px] font-semibold">
            {isPaused ? "Paused" : "Sending"}: {done.toLocaleString("en-GB")} of {counts.total.toLocaleString("en-GB")}
          </p>
          <p className="text-[13px] text-ink-3">
            {isPaused && !problem ? "Nothing goes until you resume." : null}
            {problem ? <span className="text-warn-text">{problem}</span> : null}
            {!isPaused && !problem
              ? campaign.transport === "mailbox"
                ? MAILBOX_LIMITS
                : "You can leave this page. It carries on by itself."
              : null}
          </p>
        </div>
        <div className="flex gap-2">
          <ConfirmButton
            action={stopCampaign.bind(null, campaign.id)}
            title={`Stop sending ${campaign.name}?`}
            description={`${people(counts.waiting)} still waiting will never get it. The ${counts.sent.toLocaleString("en-GB")} already sent cannot be called back. This cannot be undone.`}
            confirmLabel="Cancel the rest"
            cancelLabel={isPaused ? "Keep it paused" : "Keep sending"}
            className="btn btn-ghost"
          >
            Cancel the rest
          </ConfirmButton>
          {isPaused ? (
            <ActionButton action={resumeCampaign.bind(null, campaign.id)} className="btn btn-primary">
              <Play size={14} aria-hidden />
              Resume
            </ActionButton>
          ) : (
            <ActionButton action={pauseCampaign.bind(null, campaign.id)}>
              <Pause size={14} aria-hidden />
              Pause
            </ActionButton>
          )}
        </div>
      </div>
      <progress
        className="mt-3 h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-link [&::-webkit-progress-bar]:bg-sunken [&::-webkit-progress-value]:bg-link"
        value={done}
        max={Math.max(counts.total, 1)}
        aria-label="How much has been sent"
      />
    </section>
  );
}
