import type { Metadata } from "next";
import Link from "next/link";
import { MailX } from "lucide-react";

import { campaignTabs } from "@/components/campaigns/campaign-tabs";
import { OptOutForm } from "@/components/campaigns/opt-out-form";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { formatDateShort } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { listOptOuts, OPT_OUT_REASONS, type OptOutReason } from "@/lib/marketing/opt-outs";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { deleteOptOut } from "./actions";

export const metadata: Metadata = { title: "Opt-outs" };

const PAGE_SIZE = 50;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function OptOutsPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim() ?? "";
  const reasons = Object.entries(OPT_OUT_REASONS).map(([value, label]) => ({ value: value as OptOutReason, label }));
  const reason = reasons.find((r) => r.value === params.reason)?.value;
  const page = parsePage(params.page);
  const { rows, total } = await listOptOuts(workspace.id, {
    query: q, reason, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
  });

  return (
    <>
      <Topbar crumbs={[{ label: "Campaigns" }]} tabs={campaignTabs("opt-outs")} />
      <Page>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="order-2 min-w-0 xl:order-1">
            <p className="mb-3 text-[13.5px] text-ink-3">
              Campaigns and sequences never go to these addresses. Ordinary email from you to them still does.
            </p>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchFilter placeholder="Search addresses" />
              <SelectFilter param="reason" label="Reason" anyLabel="Any reason" options={reasons} />
            </div>
            <div className="card overflow-hidden">
              {rows.length === 0 ? (
                <EmptyState
                  icon={MailX}
                  title={q || reason ? "No address matches" : "Nobody has opted out"}
                  description={
                    q || reason
                      ? "Change the search or the reason."
                      : "People who unsubscribe, and addresses that bounce, are added here by themselves."
                  }
                />
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Address</th>
                        <th className="hidden sm:table-cell">Reason</th>
                        <th className="hidden text-right sm:table-cell">Since</th>
                        <th aria-label="Allow again" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td className="max-w-72">
                            {r.contactId ? (
                              <Link href={`/contacts/${r.contactId}`} className="font-semibold [overflow-wrap:anywhere] hover:underline">
                                {r.email}
                              </Link>
                            ) : (
                              <span className="[overflow-wrap:anywhere]">{r.email}</span>
                            )}
                            <div className="mt-1 sm:hidden">
                              <Reason reason={r.reason} detail={r.detail} />
                            </div>
                          </td>
                          <td className="hidden sm:table-cell">
                            <Reason reason={r.reason} detail={r.detail} />
                          </td>
                          <td className="hidden text-right whitespace-nowrap text-ink-3 sm:table-cell">{formatDateShort(r.createdAt)}</td>
                          <td className="text-right">
                            <ConfirmButton
                              action={deleteOptOut.bind(null, r.email)}
                              title={`Email ${r.email} again?`}
                              description="UK law (PECR) says you may not send marketing email to somebody who has asked you to stop, so only do this if they have asked to hear from you again or were added by mistake."
                              confirmLabel="Allow email again"
                              successMessage="They can be emailed again"
                              className="btn btn-ghost btn-sm"
                              ariaLabel={`Allow again: ${r.email}`}
                            >
                              Allow again
                            </ConfirmButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </div>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              noun={total === 1 ? "address" : "addresses"}
              hrefFor={(p) => withQuery("/campaigns/opt-outs", { q, reason, page: p })}
            />
          </div>
          <Section title="Opt somebody out" className="order-1 self-start xl:order-2">
            <OptOutForm />
          </Section>
        </div>
      </Page>
    </>
  );
}

function Reason({ reason, detail }: { reason: keyof typeof OPT_OUT_REASONS; detail: string | null }) {
  return (
    <>
      <Pill tone={reason === "complained" || reason === "bounced" ? "crit" : "neutral"}>{OPT_OUT_REASONS[reason]}</Pill>
      {detail ? (
        <p className="mt-0.5 max-w-64 truncate text-[12.5px] text-ink-3" title={detail}>
          {detail}
        </p>
      ) : null}
    </>
  );
}
