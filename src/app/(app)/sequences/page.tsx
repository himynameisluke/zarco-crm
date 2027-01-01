import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Route } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { formatRelative } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { percent } from "@/lib/marketing/figures";
import { SEQUENCE_STATUSES, statusOf } from "@/lib/marketing/sequence-status";
import { listSequences, sequenceTotals } from "@/lib/marketing/sequences";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Sequences" };

const PAGE_SIZE = 25;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SequencesPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim() ?? "";
  const status = SEQUENCE_STATUSES.find((s) => s.value === params.status)?.value;
  const page = parsePage(params.page);
  const [{ rows, total }, totals] = await Promise.all([
    listSequences(workspace.id, { query: q, status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    sequenceTotals(workspace.id),
  ]);
  const isFiltered = Boolean(q || status);
  const add = (
    <Link href="/sequences/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New sequence
    </Link>
  );

  return (
    <>
      <Topbar crumbs={[{ label: "Sequences" }]} actions={total > 0 || isFiltered ? add : null} />
      <Page>
        {total === 0 && !isFiltered ? (
          <div className="card">
            <EmptyState
              icon={Route}
              title="No sequences yet"
              description="A sequence follows up for you: a few emails and tasks, some days apart, that stop by themselves when somebody replies."
              action={add}
            />
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchFilter placeholder="Search sequences" />
              <SelectFilter param="status" label="Status" anyLabel="Any status" options={SEQUENCE_STATUSES.map(({ value, label }) => ({ value, label }))} />
            </div>
            <div className="card overflow-hidden">
              {rows.length === 0 ? (
                <EmptyState icon={Route} title="No sequence matches" description="Change the search or the status." />
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Status</th>
                        <th className="text-right">Steps</th>
                        <th className="text-right">In it now</th>
                        <th className="text-right">Replied</th>
                        <th className="hidden text-right md:table-cell">Changed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ sequence: s, steps }) => {
                        const t = totals.get(s.id);
                        const look = statusOf(SEQUENCE_STATUSES, s.status);
                        return (
                          <tr key={s.id}>
                            <td className="max-w-96">
                              <Link href={`/sequences/${s.id}`} className="font-semibold hover:underline">
                                {s.name}
                              </Link>
                              {s.description ? <p className="truncate text-[13px] text-ink-3">{s.description}</p> : null}
                            </td>
                            <td>
                              <Pill tone={look.tone}>{look.label}</Pill>
                            </td>
                            <td className="t-num text-right">{steps}</td>
                            <td className="t-num text-right">{(t?.active ?? 0).toLocaleString("en-GB")}</td>
                            <td className="t-num text-right" title={t ? `${t.replied} of ${t.total}` : undefined}>
                              {percent(t?.replied ?? 0, t?.total ?? 0)}
                            </td>
                            <td className="hidden text-right whitespace-nowrap text-ink-3 md:table-cell">
                              {formatRelative(s.updatedAt)}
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
              noun={total === 1 ? "sequence" : "sequences"}
              hrefFor={(p) => withQuery("/sequences", { q, status, page: p })}
            />
          </>
        )}
      </Page>
    </>
  );
}
