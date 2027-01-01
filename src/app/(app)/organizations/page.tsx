import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";

import { ListToolbar } from "@/components/crm/list-toolbar";
import { MoreMenu } from "@/components/crm/more-menu";
import { RecordTable, type TableRow } from "@/components/crm/record-table";
import { SavedViewControls } from "@/components/crm/saved-view-controls";
import { TagList } from "@/components/crm/tag-list";
import { EmptyState } from "@/components/empty-state";
import { CompanyLogo } from "@/components/kit/avatar";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { getCompanyName } from "@/lib/crm/contacts-queries";
import { formatTotals } from "@/lib/crm/organizations-figures";
import { COMPANY_LIST, readCompanyList } from "@/lib/crm/organizations-filters";
import { COMPANIES_PER_PAGE, companyTags, listCompanies, type CompanyRow } from "@/lib/crm/organizations-queries";
import {
  CONTACTED_OPTIONS,
  counted,
  hasFilters,
  listHref,
  listQuery,
  listTabs,
  OPEN_DEAL_OPTIONS,
  sortLinks,
  type SearchParams,
} from "@/lib/crm/views";
import { getSavedViews } from "@/lib/crm/views-saved";
import { COMPANY_KINDS, LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { formatAgo } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Companies" };

const SORTS = [
  { value: "updated", label: "Last edited" },
  { value: "name", label: "Name" },
  { value: "kind", label: "Kind" },
  { value: "pipeline", label: "Open pipeline" },
  { value: "people", label: "People" },
  { value: "contacted", label: "Last contacted" },
];

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const state = readCompanyList(params);
  const query = listQuery(COMPANY_LIST, state);

  const [{ rows, total, page }, views, members, tags, parent] = await Promise.all([
    listCompanies(workspace, state, parsePage(oneParam(params.page))),
    getSavedViews(workspace, "organizations"),
    getWorkspaceMembers(workspace.id),
    companyTags(workspace.id),
    state.filters.parent ? getCompanyName(workspace.id, state.filters.parent) : null,
  ]);
  const view = views.find((v) => v.id === oneParam(params.view)) ?? null;
  const owners = members.map((m) => ({ value: m.id, label: m.name }));
  const ownerNames = new Map(members.map((m) => [m.id, m.name]));
  const sort = sortLinks(COMPANY_LIST, state, view?.id);
  const filtered = hasFilters(state);

  return (
    <>
      <Topbar
        crumbs={[{ label: "Companies" }]}
        tabs={listTabs(COMPANY_LIST, state, views, view?.id, "All companies")}
        actions={
          <>
            <MoreMenu
              items={[
                { label: "Import from CSV", href: "/organizations/import" },
                { label: filtered ? "Export these to CSV" : "Export to CSV", href: `/organizations/export?${query}`, download: true },
                { label: "Possible duplicates", href: "/organizations/duplicates" },
              ]}
            />
            <Link href="/organizations/new" className="btn btn-primary">
              <Plus size={15} aria-hidden /> New company
            </Link>
          </>
        }
      />
      <Page>
        <ListToolbar
          searchPlaceholder="Name, domain, phone or town"
          active={Object.keys(state.filters).filter((k) => k !== "q").length}
          clearHref={query ? COMPANY_LIST.path : undefined}
          sorts={SORTS}
          sort={state.sort}
          filters={[
            { param: "kind", label: "Kind", anyLabel: "Any kind", options: [...COMPANY_KINDS] },
            {
              param: "owner",
              label: "Owner",
              anyLabel: "Any owner",
              options: [{ value: "me", label: "You" }, { value: "none", label: "Nobody" }, ...owners],
            },
            { param: "contacted", label: "Last contacted", anyLabel: "Contacted any time", options: [...CONTACTED_OPTIONS] },
            { param: "deal", label: "Open deals", anyLabel: "Any deals", options: [...OPEN_DEAL_OPTIONS] },
            {
              param: "source",
              label: "Source",
              anyLabel: "Any source",
              options: [...LEAD_SOURCES, { value: "none", label: "No source" }],
            },
            ...(tags.length > 0
              ? [{ param: "tag", label: "Tag", anyLabel: "Any tag", options: tags.map((t) => ({ value: t, label: t })) }]
              : []),
          ]}
        >
          <SavedViewControls entity="organizations" query={query} view={view} path={COMPANY_LIST.path} />
        </ListToolbar>
        {parent ? (
          <p className="mb-3 text-[13.5px] text-ink-3">
            Only companies that belong to{" "}
            <Link href={`/organizations/${state.filters.parent}`} className="link">
              {parent}
            </Link>
          </p>
        ) : null}

        {rows.length === 0 ? (
          <div className="card">
            {filtered ? (
              <EmptyState
                icon={Building2}
                title="No company matches"
                description="Try fewer filters, or part of the name."
                action={
                  <Link className="btn" href={COMPANY_LIST.path}>
                    Show all companies
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icon={Building2}
                title="No companies yet"
                description="Add the companies you deal with, or bring them in from a spreadsheet."
                action={
                  <Link className="btn" href="/organizations/import">
                    Import from CSV
                  </Link>
                }
              />
            )}
          </div>
        ) : (
          <>
            <RecordTable
              key={query}
              entity="organizations"
              total={total}
              query={query}
              bulk={{ owners, stages: COMPANY_KINDS.map(({ value, label }) => ({ value, label })), tags }}
              columns={[
                { label: "Name", ...sort("name") },
                { label: "Kind", ...sort("kind") },
                { label: "Industry", from: "lg", ...sort("industry") },
                { label: "Tags", from: "xl" },
                { label: "People", numeric: true, ...sort("people") },
                { label: "Open pipeline", numeric: true, ...sort("pipeline") },
                { label: "Owner", from: "lg", ...sort("owner") },
                { label: "Last contacted", ...sort("contacted") },
              ]}
              rows={rows.map((row) => companyRow(row, ownerNames))}
            />
            <Pagination
              page={page}
              pageSize={COMPANIES_PER_PAGE}
              total={total}
              noun={total === 1 ? "company" : "companies"}
              hrefFor={(n) => listHref(COMPANY_LIST, state, { page: n, view: view?.id })}
            />
          </>
        )}
      </Page>
    </>
  );
}

function companyRow(row: CompanyRow, ownerNames: Map<string, string>): TableRow {
  const href = `/organizations/${row.id}`;
  const kind = term(COMPANY_KINDS, row.kind);
  const owner = row.ownerId ? ownerNames.get(row.ownerId) : undefined;
  const contacted = row.lastContactedAt ? formatAgo(row.lastContactedAt) : "Never";
  const pipeline = formatTotals(row.openValue);
  const nameLink = (
    <Link href={href} className="block truncate font-semibold hover:underline">
      {row.name}
    </Link>
  );

  return {
    id: row.id,
    name: row.name,
    href,
    cells: [
      <div key="name" className="flex max-w-72 items-center gap-2.5">
        <CompanyLogo name={row.name} logoUrl={row.logoUrl} size={30} />
        <div className="min-w-0">
          {nameLink}
          {row.domain ? <p className="truncate text-[12.5px] text-ink-3">{row.domain}</p> : null}
        </div>
      </div>,
      <Pill key="kind" tone={kind.tone}>
        {kind.label}
      </Pill>,
      <span key="industry" className="block max-w-40 truncate">
        {row.industry}
      </span>,
      <TagList key="tags" tags={row.tags} max={2} />,
      row.people ? (
        <Link key="people" href={`${href}?tab=people`} className="hover:underline">
          {row.people.toLocaleString("en-GB")}
        </Link>
      ) : null,
      pipeline,
      <span key="owner" className="block max-w-32 truncate">
        {owner}
      </span>,
      <span key="contacted" className="block whitespace-nowrap text-ink-2 first-letter:uppercase">
        {contacted}
      </span>,
    ],
    card: (
      <div className="flex gap-2.5">
        <CompanyLogo name={row.name} logoUrl={row.logoUrl} size={34} className="mt-0.5" />
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {nameLink}
              <p className="truncate text-[13px] text-ink-3">
                {[row.domain, row.industry].filter(Boolean).join(", ") || "No domain"}
              </p>
            </div>
            <Pill tone={kind.tone} className="shrink-0">
              {kind.label}
            </Pill>
          </div>
          <p className="text-[13px] text-ink-3">
            {[
              pipeline ? `${pipeline} open` : null,
              row.people ? counted(row.people, "person", "people") : null,
              row.lastContactedAt ? `contacted ${contacted}` : "never contacted",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
    ),
  };
}
