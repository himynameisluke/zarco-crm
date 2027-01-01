import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Columns3, Download, Plus, SquareKanban, Table2, X } from "lucide-react";

import { DealsBoard } from "@/components/deals/board";
import { DealFilters } from "@/components/deals/deal-filters";
import { DealTable, type SortLink } from "@/components/deals/deal-table";
import { EmptyState } from "@/components/empty-state";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { boardColumns } from "@/lib/deals/board";
import { DEAL_SORTS, dealsHref, describeFilters, parseSort, sortDeals, type DealSort } from "@/lib/deals/filters";
import { dealHealth } from "@/lib/deals/health";
import { findDeals } from "@/lib/deals/queries";
import { formatTotals } from "@/lib/deals/totals";
import { oneParam } from "@/lib/ids";
import { pipeline, tally } from "@/lib/reports/metrics";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { DEAL_STAGES, type DealStage } from "./schema";

export const metadata: Metadata = { title: "Deals" };

const PAGE_SIZE = 50;
const CARDS = 50;

const plural = (n: number, noun: string) => `${n.toLocaleString("en-GB")} ${noun}${n === 1 ? "" : "s"}`;

export default async function DealsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const view = oneParam(params.view) === "table" ? "table" : "board";
  // The board has a column for each stage, so it has no use for a stage filter.
  const { all, deals, filters, context } = await findDeals(workspace.id, user.id, {
    ...params,
    stage: view === "table" ? params.stage : undefined,
  });
  const members = await getWorkspaceMembers(workspace.id);

  const owners = members.map((m) => ({ value: m.id, label: m.name }));
  const tags = [...new Set(all.flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b));
  const companyName = all.find((d) => d.organizationId === filters.company)?.organizationName;
  const described = describeFilters(filters, {
    owner: members.find((m) => m.id === filters.owner)?.name,
    company: companyName ?? undefined,
  });
  const open = pipeline(deals);
  const matched = tally(deals);
  const [won, lost] = (["won", "lost"] as const).map((stage) => tally(deals.filter((d) => d.stage === stage)));
  const groups = [
    { label: "open", count: open.count, worth: `worth ${formatTotals(open.value)}, or ${formatTotals(open.weighted)} weighted` },
    { label: "won", count: won.count, worth: `worth ${formatTotals(won.value)}` },
    { label: "lost", count: lost.count, worth: `worth ${formatTotals(lost.value)}` },
  ].filter((g) => g.count > 0);

  const viewParam = view === "table" ? "table" : undefined;
  const { sort, descending } = parseSort(params);
  const order = { sort: oneParam(params.sort) ? sort : undefined, dir: descending ? "desc" : undefined };
  const page = Math.min(parsePage(params.page), Math.max(1, Math.ceil(deals.length / PAGE_SIZE)));

  const filterBar = (
    <div className="space-y-2.5">
      <DealFilters
        owners={[{ value: "me", label: "Mine" }, { value: "none", label: "Nobody's" }, ...owners]}
        tags={tags}
        company={filters.company && companyName ? { id: filters.company, label: companyName } : null}
        showStage={view === "table"}
        active={described.filter((f) => f.key !== "q").length}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-ink-3">
        <p className="t-num" data-testid="deal-totals">
          {groups.length === 1 ? (
            <>
              <span className="font-semibold text-ink">{plural(deals.length, `${groups[0].label} deal`)}</span>{" "}
              {groups[0].worth}
            </>
          ) : (
            // Not one sum: what was lost is not worth anything, and what was won is no longer to play for.
            <>
              <span className="font-semibold text-ink">{plural(deals.length, "deal")}</span>
              {groups.map((g, i) => (
                <Fragment key={g.label}>
                  {i === 0 ? ": " : ", "}
                  <span className="font-semibold text-ink">
                    {g.count.toLocaleString("en-GB")} {g.label}
                  </span>{" "}
                  {g.worth}
                </Fragment>
              ))}
            </>
          )}
          {matched.unpriced > 0 ? `. ${matched.unpriced.toLocaleString("en-GB")} without a value` : ""}
        </p>
        {described.map((f) => (
          <Link
            key={f.key}
            href={dealsHref({ ...filters, [f.key]: undefined }, { view: viewParam, ...order })}
            aria-label={`Remove filter: ${f.label}`}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-ink-2 hover:bg-sunken pointer-coarse:h-10"
          >
            {f.label}
            <X size={13} aria-hidden />
          </Link>
        ))}
        {described.length > 1 ? (
          <Link href={dealsHref({}, { view: viewParam })} className="link">
            Clear all
          </Link>
        ) : null}
      </div>
    </div>
  );

  const nothing = (
    <EmptyState
      icon={SquareKanban}
      title={all.length === 0 ? "No deals yet" : "No deals match"}
      description={
        all.length === 0
          ? "A deal is a piece of work you might win. Add the first one and it shows here under its stage."
          : "Take a filter off to see more."
      }
      action={
        <Link href={all.length === 0 ? "/deals/new" : dealsHref({}, { view: viewParam })} className="btn">
          {all.length === 0 ? "New deal" : "Clear the filters"}
        </Link>
      }
    />
  );

  const sorted = view === "table" ? sortDeals(deals, sort, descending) : [];
  const sortLinks = Object.fromEntries(
    DEAL_SORTS.map((key): [DealSort, SortLink] => {
      const current = key === sort;
      return [
        key,
        {
          href: dealsHref(filters, { view: "table", sort: key, dir: current && !descending ? "desc" : undefined }),
          direction: current ? (descending ? "descending" : "ascending") : undefined,
        },
      ];
    }),
  ) as Record<DealSort, SortLink>;

  return (
    <>
      <Topbar
        crumbs={[{ label: "Deals" }]}
        tabs={[
          { id: "board", label: "Board", icon: Columns3, href: dealsHref({ ...filters, stage: undefined }), active: view === "board" },
          { id: "table", label: "Table", icon: Table2, href: dealsHref(filters, { view: "table" }), active: view === "table" },
        ]}
        actions={
          <>
            {deals.length > 0 ? (
              <a href={dealsHref(filters, order).replace("/deals", "/deals/export")} download className="btn">
                <Download size={15} aria-hidden />
                <span className="max-sm:sr-only">Export</span>
              </a>
            ) : null}
            <Link href="/deals/new" className="btn btn-primary">
              <Plus size={15} aria-hidden />
              New deal
            </Link>
          </>
        }
      />
      {view === "board" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {all.length > 0 ? <div className="shrink-0 px-4 pt-4 pb-3 sm:px-6">{filterBar}</div> : null}
          {deals.length === 0 ? (
            nothing
          ) : (
            <DealsBoard
              columns={boardColumns(deals, { ...context, limit: CARDS })}
              tableHrefs={
                Object.fromEntries(
                  DEAL_STAGES.map((stage) => [stage, dealsHref({ ...filters, stage }, { view: "table" })]),
                ) as Record<DealStage, string>
              }
            />
          )}
        </div>
      ) : (
        <Page>
          {all.length > 0 ? <div className="mb-3">{filterBar}</div> : null}
          {deals.length === 0 ? (
            nothing
          ) : (
            <>
              <DealTable
                // A new set of filters is a new list: nothing stays selected out of sight.
                key={dealsHref(filters)}
                deals={sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((d) => ({
                  id: d.id,
                  name: d.name,
                  stage: d.stage,
                  valuePence: d.valuePence,
                  currency: d.currency,
                  organizationName: d.organizationName,
                  ownerName: d.ownerName,
                  closeDate: d.closeDate,
                  nextStep: d.nextStep,
                  nextStepDate: d.nextStepDate,
                  health: dealHealth(d, context.now, context.staleDays),
                }))}
                total={deals.length}
                query={dealsHref(filters).split("?")[1] ?? ""}
                sorts={sortLinks}
                owners={owners}
              />
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={deals.length}
                noun={deals.length === 1 ? "deal" : "deals"}
                hrefFor={(n) => dealsHref(filters, { view: "table", ...order, page: n > 1 ? String(n) : undefined })}
              />
            </>
          )}
        </Page>
      )}
    </>
  );
}
