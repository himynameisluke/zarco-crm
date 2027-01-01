import type { Metadata } from "next";
import Link from "next/link";
import { ListFilter, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { leftOut } from "@/components/marketing/audience-summary";
import { Topbar } from "@/components/nav/topbar";
import { formatRelative } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { countLists, listLists } from "@/lib/marketing/lists";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const metadata: Metadata = { title: "Lists" };

const PAGE_SIZE = 25;
const KINDS = [
  { value: "dynamic", label: "Live" },
  { value: "static", label: "Fixed" },
];

export default async function ListsPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim() ?? "";
  const kind = KINDS.find((k) => k.value === params.kind)?.value as "static" | "dynamic" | undefined;
  const page = parsePage(params.page);
  const { lists, total } = await listLists(workspace.id, {
    query: q, kind, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
  });
  const hasAny = total > 0 || (await countLists(workspace.id)) > 0;
  const add = (
    <Link href="/lists/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New list
    </Link>
  );

  return (
    <>
      <Topbar crumbs={[{ label: "Lists" }]} actions={hasAny ? add : null} />
      <Page>
        {!hasAny ? (
          <div className="card">
            <EmptyState
              icon={ListFilter}
              title="No lists yet"
              description="A list is who a campaign or a sequence goes to. Set filters and it keeps itself up to date, or pick the people yourself."
              action={add}
            />
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchFilter placeholder="Search lists" />
              <SelectFilter param="kind" label="Kind of list" anyLabel="Live and fixed" options={KINDS} />
            </div>
            <div className="card overflow-hidden">
              {lists.length === 0 ? (
                <EmptyState icon={ListFilter} title="No list matches" description="Change the search or the filter." />
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Kind</th>
                        <th className="text-right">People</th>
                        <th className="text-right">Can be emailed</th>
                        <th className="hidden text-right md:table-cell">Changed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lists.map(({ list, counts }) => (
                        <tr key={list.id}>
                          <td className="max-w-80">
                            <Link href={`/lists/${list.id}`} className="font-semibold hover:underline">
                              {list.name}
                            </Link>
                            {list.description ? (
                              <p className="truncate text-[13px] text-ink-3">{list.description}</p>
                            ) : null}
                          </td>
                          <td>
                            <Pill tone={list.kind === "dynamic" ? "info" : "neutral"}>
                              {list.kind === "dynamic" ? "Live" : "Fixed"}
                            </Pill>
                          </td>
                          <td className="t-num text-right">{counts.total.toLocaleString("en-GB")}</td>
                          <td className="t-num text-right" title={leftOut(counts) || undefined}>
                            {counts.reachable.toLocaleString("en-GB")}
                          </td>
                          <td className="hidden text-right whitespace-nowrap text-ink-3 md:table-cell">
                            {formatRelative(list.updatedAt)}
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
              noun={total === 1 ? "list" : "lists"}
              hrefFor={(p) => withQuery("/lists", { q, kind, page: p })}
            />
          </>
        )}
      </Page>
    </>
  );
}
