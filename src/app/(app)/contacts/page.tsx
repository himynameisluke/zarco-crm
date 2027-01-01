import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Users } from "lucide-react";

import { ListToolbar } from "@/components/crm/list-toolbar";
import { MoreMenu } from "@/components/crm/more-menu";
import { RecordTable, type TableRow } from "@/components/crm/record-table";
import { SavedViewControls } from "@/components/crm/saved-view-controls";
import { ScoreBadge } from "@/components/crm/score-badge";
import { TagList } from "@/components/crm/tag-list";
import { EmptyState } from "@/components/empty-state";
import { PersonAvatar } from "@/components/kit/avatar";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { CONTACT_LIST, readContactList } from "@/lib/crm/contacts-filters";
import { CONTACTS_PER_PAGE, contactTags, getCompanyName, listContacts, type ContactRow } from "@/lib/crm/contacts-queries";
import { contactName } from "@/lib/crm/names";
import {
  CONTACTED_OPTIONS,
  hasFilters,
  listHref,
  listQuery,
  listTabs,
  OPEN_DEAL_OPTIONS,
  sortLinks,
  type SearchParams,
} from "@/lib/crm/views";
import { getSavedViews } from "@/lib/crm/views-saved";
import { LEAD_SOURCES, LIFECYCLE_STAGES, term } from "@/lib/crm/vocabulary";
import { formatAgo } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Contacts" };

const SORTS = [
  { value: "updated", label: "Last edited" },
  { value: "name", label: "Name" },
  { value: "company", label: "Company" },
  { value: "stage", label: "Stage" },
  { value: "score", label: "Score" },
  { value: "deals", label: "Open deals" },
  { value: "contacted", label: "Last contacted" },
];

export default async function ContactsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const state = readContactList(params);
  const query = listQuery(CONTACT_LIST, state);

  const [{ rows, total, page }, views, members, tags, company] = await Promise.all([
    listContacts(workspace, state, parsePage(oneParam(params.page))),
    getSavedViews(workspace, "contacts"),
    getWorkspaceMembers(workspace.id),
    contactTags(workspace.id),
    state.filters.company && state.filters.company !== "none"
      ? getCompanyName(workspace.id, state.filters.company)
      : null,
  ]);
  const view = views.find((v) => v.id === oneParam(params.view)) ?? null;
  const owners = members.map((m) => ({ value: m.id, label: m.name }));
  const ownerNames = new Map(members.map((m) => [m.id, m.name]));
  const sort = sortLinks(CONTACT_LIST, state, view?.id);
  const filtered = hasFilters(state);

  return (
    <>
      <Topbar
        crumbs={[{ label: "Contacts" }]}
        tabs={listTabs(CONTACT_LIST, state, views, view?.id, "All contacts")}
        actions={
          <>
            <MoreMenu
              items={[
                { label: "Import from CSV", href: "/contacts/import" },
                { label: filtered ? "Export these to CSV" : "Export to CSV", href: `/contacts/export?${query}`, download: true },
                { label: "Possible duplicates", href: "/contacts/duplicates" },
              ]}
            />
            <Link href="/contacts/new" className="btn btn-primary">
              <Plus size={15} aria-hidden /> New contact
            </Link>
          </>
        }
      />
      <Page>
        <ListToolbar
          searchPlaceholder="Name, email, phone or company"
          active={Object.keys(state.filters).filter((k) => k !== "q").length}
          clearHref={query ? CONTACT_LIST.path : undefined}
          sorts={SORTS}
          sort={state.sort}
          filters={[
            { param: "stage", label: "Stage", anyLabel: "Any stage", options: [...LIFECYCLE_STAGES] },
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
          <SavedViewControls entity="contacts" query={query} view={view} path={CONTACT_LIST.path} />
        </ListToolbar>
        {company ? (
          <p className="mb-3 text-[13.5px] text-ink-3">
            Only people at{" "}
            <Link href={`/organizations/${state.filters.company}`} className="link">
              {company}
            </Link>
          </p>
        ) : null}

        {rows.length === 0 ? (
          <div className="card">
            {filtered ? (
              <EmptyState
                icon={Users}
                title="Nobody matches"
                description="Try fewer filters, or part of the name."
                action={
                  <Link className="btn" href={CONTACT_LIST.path}>
                    Show all contacts
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icon={Users}
                title="No contacts yet"
                description="Add the people you deal with, or bring them in from a spreadsheet."
                action={
                  <Link className="btn" href="/contacts/import">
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
              entity="contacts"
              total={total}
              query={query}
              bulk={{ owners, stages: LIFECYCLE_STAGES.map(({ value, label }) => ({ value, label })), tags }}
              columns={[
                { label: "Name", ...sort("name") },
                { label: "Company", ...sort("company") },
                { label: "Email and phone", ...sort("email") },
                { label: "Stage", ...sort("stage") },
                { label: "Tags", from: "2xl" },
                { label: "Deals", numeric: true, from: "lg", ...sort("deals") },
                { label: "Score", ...sort("score") },
                { label: "Owner", from: "lg", ...sort("owner") },
                { label: "Last contacted", ...sort("contacted") },
              ]}
              rows={rows.map((row) => contactRow(row, ownerNames))}
            />
            <Pagination
              page={page}
              pageSize={CONTACTS_PER_PAGE}
              total={total}
              noun={total === 1 ? "contact" : "contacts"}
              hrefFor={(n) => listHref(CONTACT_LIST, state, { page: n, view: view?.id })}
            />
          </>
        )}
      </Page>
    </>
  );
}

function contactRow(row: ContactRow, ownerNames: Map<string, string>): TableRow {
  const name = contactName(row);
  const href = `/contacts/${row.id}`;
  const stage = term(LIFECYCLE_STAGES, row.stage);
  const owner = row.ownerId ? ownerNames.get(row.ownerId) : undefined;
  const contacted = row.lastContactedAt ? formatAgo(row.lastContactedAt) : "Never";
  const nameLink = (
    <Link href={href} className="block truncate font-semibold hover:underline">
      {name}
    </Link>
  );
  const company = row.organizationId ? (
    <Link href={`/organizations/${row.organizationId}`} className="block truncate hover:underline">
      {row.company}
    </Link>
  ) : null;

  return {
    id: row.id,
    name,
    href,
    cells: [
      <div key="name" className="flex max-w-60 items-center gap-2.5">
        <PersonAvatar name={name} size={30} />
        <div className="min-w-0">
          {nameLink}
          {row.title ? <p className="truncate text-[12.5px] text-ink-3">{row.title}</p> : null}
        </div>
      </div>,
      <div key="company" className="max-w-44">
        {company}
      </div>,
      <div key="email" className="max-w-48 min-[1400px]:max-w-60">
        {row.email ? (
          <a href={`mailto:${row.email}`} className="block truncate hover:underline">
            {row.email}
          </a>
        ) : null}
        {row.phone ? (
          <a href={`tel:${row.phone}`} className="block truncate text-[12.5px] text-ink-3 hover:underline">
            {row.phone}
          </a>
        ) : null}
      </div>,
      <Pill key="stage" tone={stage.tone}>
        {stage.label}
      </Pill>,
      <TagList key="tags" tags={row.tags} max={2} />,
      row.openDeals || null,
      <ScoreBadge key="score" contactId={row.id} score={row.score} />,
      <span key="owner" className="block max-w-32 truncate">
        {owner}
      </span>,
      <span key="contacted" className="block whitespace-nowrap text-ink-2 first-letter:uppercase">
        {contacted}
      </span>,
    ],
    card: (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {nameLink}
            <p className="truncate text-[13px] text-ink-3">{[row.title, row.company].filter(Boolean).join(", ")}</p>
          </div>
          <Pill tone={stage.tone} className="shrink-0">
            {stage.label}
          </Pill>
        </div>
        <p className="text-[13px] text-ink-3">
          {row.lastContactedAt ? `Contacted ${contacted}` : "Never contacted"}
          {owner ? `, owned by ${owner}` : ""}
        </p>
        <div className="flex gap-2 empty:hidden">
          {row.phone ? (
            <a href={`tel:${row.phone}`} className="btn btn-sm">
              Call
            </a>
          ) : null}
          {row.email ? (
            <a href={`mailto:${row.email}`} className="btn btn-sm" title={row.email}>
              Email
            </a>
          ) : null}
        </div>
      </div>
    ),
  };
}
