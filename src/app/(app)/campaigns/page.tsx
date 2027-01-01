import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone, Plus } from "lucide-react";

import { campaignTabs } from "@/components/campaigns/campaign-tabs";
import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { formatDateTime, formatRelative } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { CAMPAIGN_STATUSES, campaignStatus } from "@/lib/marketing/campaign-status";
import { campaignCounts, listCampaigns } from "@/lib/marketing/campaigns";
import { deliveredCount, percent } from "@/lib/marketing/figures";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Campaigns" };

const PAGE_SIZE = 25;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function CampaignsPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim() ?? "";
  const status = CAMPAIGN_STATUSES.find((s) => s.value === params.status)?.value;
  const page = parsePage(params.page);
  const [{ rows, total }, connection] = await Promise.all([
    listCampaigns(workspace.id, { query: q, status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    getResendConnection(workspace.id),
  ]);
  const figures = await campaignCounts(rows.map((r) => r.campaign.id));
  const isFiltered = Boolean(q || status);
  const add = (
    <Link href="/campaigns/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New campaign
    </Link>
  );

  return (
    <>
      <Topbar
        crumbs={[{ label: "Campaigns" }]}
        tabs={campaignTabs("campaigns")}
        actions={total > 0 || isFiltered ? add : null}
      />
      <Page>
        {total === 0 && !isFiltered ? (
          <div className="card">
            <EmptyState
              icon={Megaphone}
              title="No campaigns yet"
              description="A campaign is one email to everyone on a list. Write it, check it, send it, and see who opened and clicked."
              action={add}
            />
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchFilter placeholder="Search campaigns" />
              <SelectFilter param="status" label="Status" anyLabel="Any status" options={CAMPAIGN_STATUSES.map(({ value, label }) => ({ value, label }))} />
            </div>
            <div className="card overflow-hidden">
              {rows.length === 0 ? (
                <EmptyState icon={Megaphone} title="No campaign matches" description="Change the search or the status." />
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Status</th>
                        <th className="text-right">People</th>
                        <th className="text-right">Opened</th>
                        <th className="text-right">Clicked</th>
                        <th className="hidden text-right md:table-cell">When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ campaign: c, listName }) => {
                        const counts = figures.get(c.id);
                        const s = campaignStatus(c.status);
                        const hasGone = Boolean(counts) && c.status !== "draft" && c.status !== "scheduled";
                        const delivered = counts
                          ? deliveredCount(counts, c.transport === "resend" && Boolean(connection?.hasWebhook)).value
                          : 0;
                        return (
                          <tr key={c.id}>
                            <td className="max-w-96">
                              <Link href={`/campaigns/${c.id}`} className="font-semibold hover:underline">
                                {c.name}
                              </Link>
                              <p className="truncate text-[13px] text-ink-3">{c.subject || "No subject yet"}</p>
                            </td>
                            <td>
                              <Pill tone={s.tone}>{s.label}</Pill>
                            </td>
                            <td className="t-num text-right">
                              {hasGone && counts ? (
                                counts.total.toLocaleString("en-GB")
                              ) : (
                                <span className="text-ink-3">{listName ?? "No list"}</span>
                              )}
                            </td>
                            <td className="t-num text-right">{hasGone && counts ? percent(counts.opened, delivered) : ""}</td>
                            <td className="t-num text-right">{hasGone && counts ? percent(counts.clicked, delivered) : ""}</td>
                            <td className="hidden text-right whitespace-nowrap text-ink-3 md:table-cell">
                              {c.status === "scheduled"
                                ? formatDateTime(c.scheduledAt)
                                : formatRelative(c.sentAt ?? c.updatedAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </div>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              noun={total === 1 ? "campaign" : "campaigns"}
              hrefFor={(p) => withQuery("/campaigns", { q, status, page: p })}
            />
          </>
        )}
      </Page>
    </>
  );
}
