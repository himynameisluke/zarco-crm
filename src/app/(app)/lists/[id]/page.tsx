import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Send, Trash2, Users, X } from "lucide-react";

import { deleteList, removeFromList } from "@/app/(app)/lists/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { ActionButton } from "@/components/marketing/action-button";
import { AddPeople } from "@/components/marketing/add-people";
import { AudienceSummary, ReachPill } from "@/components/marketing/audience-summary";
import { Topbar } from "@/components/nav/topbar";
import { contactName } from "@/lib/crm/names";
import { idParam, oneParam } from "@/lib/ids";
import { countAudience, getList, listAudience, listOptions, sourceOf, type Reach } from "@/lib/marketing/audience";
import { describeFilters, parseFilters } from "@/lib/marketing/filters";
import { ownerNames, unsentCampaignsUsing } from "@/lib/marketing/lists";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PAGE_SIZE = 50;
const REACH = [
  { value: "ok", label: "Can be emailed" },
  { value: "no_address", label: "No email address" },
  { value: "opted_out", label: "Opted out" },
  { value: "bounced", label: "Address bounced" },
];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const list = await getList(workspace.id, idParam((await params).id));
  return { title: list?.name ?? "List" };
}

export default async function ListPage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const list = await getList(workspace.id, id);
  if (!list) notFound();
  const query = await searchParams;
  const q = oneParam(query.q)?.trim() ?? "";
  const reach = REACH.find((r) => r.value === query.reach)?.value as Reach | undefined;
  const page = parsePage(query.page);
  const isLive = list.kind === "dynamic";
  const source = sourceOf(list);
  const [counts, { people, total }, campaigns, owners, lists] = await Promise.all([
    countAudience(workspace.id, source),
    listAudience(workspace.id, source, { query: q, reach, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    unsentCampaignsUsing(workspace.id, id),
    isLive ? ownerNames(workspace.id) : {},
    isLive ? [] : listOptions(workspace.id),
  ]);
  const filters = isLive ? parseFilters(list.filters) : null;
  const described = filters ? describeFilters(filters, owners) : [];

  return (
    <>
      <Topbar
        crumbs={[{ label: "Lists", href: "/lists" }, { label: list.name }]}
        actions={
          <>
            <ConfirmButton
              action={deleteList.bind(null, id)}
              title={`Delete ${list.name}?`}
              description={
                campaigns.length > 0
                  ? `The people on it stay in your contacts. ${campaigns.length === 1 ? `The draft "${campaigns[0].name}" uses` : `${campaigns.length} drafts use`} this list and will have nobody to go to.`
                  : "The people on it stay in your contacts. This cannot be undone."
              }
              confirmLabel="Delete list"
              className="btn btn-ghost btn-icon"
              ariaLabel="Delete list"
            >
              <Trash2 size={16} aria-hidden />
            </ConfirmButton>
            <Link href={`/lists/${id}/edit`} className="btn">
              <Pencil size={14} aria-hidden />
              <span className="max-sm:sr-only">{isLive ? "Edit filters" : "Edit"}</span>
            </Link>
            {counts.reachable > 0 ? (
              <Link href={`/campaigns/new?list=${id}`} className="btn btn-primary">
                <Send size={14} aria-hidden />
                New campaign
              </Link>
            ) : null}
          </>
        }
      />
      <Page>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="order-2 min-w-0 xl:order-1">
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchFilter placeholder="Search this list" />
              <SelectFilter param="reach" label="Can they be emailed" anyLabel="Everyone" options={REACH} />
            </div>
            <div className="card overflow-hidden">
              {people.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title={q || reach ? "Nobody here matches" : "Nobody is on this list yet"}
                  description={
                    q || reach
                      ? "Change the search or the filter."
                      : isLive
                        ? "People appear here as soon as they match the filters."
                        : "Add the first people with the panel beside this."
                  }
                />
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th className="hidden md:table-cell">Company</th>
                        <th className="hidden sm:table-cell">Email</th>
                        <th>Status</th>
                        {isLive ? null : <th aria-label="Take off the list" className="w-12" />}
                      </tr>
                    </thead>
                    <tbody>
                      {people.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <Link href={`/contacts/${p.id}`} className="font-semibold hover:underline">
                              {contactName(p)}
                            </Link>
                          </td>
                          <td className="hidden md:table-cell">
                            {p.organizationId ? (
                              <Link href={`/organizations/${p.organizationId}`} className="hover:underline">
                                {p.company}
                              </Link>
                            ) : null}
                          </td>
                          <td className="hidden text-ink-3 sm:table-cell">{p.email}</td>
                          <td>
                            <ReachPill reach={p.reach} />
                          </td>
                          {isLive ? null : (
                            <td className="text-right">
                              <ActionButton
                                action={removeFromList.bind(null, id, p.id)}
                                className="btn btn-ghost btn-icon"
                                ariaLabel={`Take ${contactName(p)} off the list`}
                              >
                                <X size={15} aria-hidden />
                              </ActionButton>
                            </td>
                          )}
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
              noun={total === 1 ? "person" : "people"}
              hrefFor={(p) => withQuery(`/lists/${id}`, { q, reach, page: p })}
            />
          </div>
          <div className="order-1 grid content-start gap-4 xl:order-2">
            <Section
              title={isLive ? "Live list" : "Fixed list"}
              description={list.description}
              action={<Pill tone={isLive ? "info" : "neutral"}>{isLive ? "Updates itself" : "You choose who"}</Pill>}
            >
              <AudienceSummary counts={counts} />
              {isLive ? (
                <div className="mt-3 border-t border-line-soft pt-3 text-[13.5px]">
                  {filters === null ? (
                    <p className="text-crit-text">The filters cannot be read. Edit them to set them again.</p>
                  ) : described.length === 0 ? (
                    <p className="text-ink-3">No filters, so it is everyone in your contacts.</p>
                  ) : (
                    <ul className="grid gap-1">
                      {described.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </Section>
            {isLive ? null : (
              <Section title="Add people" className="overflow-visible">
                <AddPeople listId={id} otherLists={lists.filter((l) => l.id !== id)} />
              </Section>
            )}
            {campaigns.length > 0 ? (
              <Section title="Waiting to go to this list">
                <ul className="grid gap-1.5 text-[13.5px]">
                  {campaigns.map((c) => (
                    <li key={c.id}>
                      <Link href={`/campaigns/${c.id}`} className="link">
                        {c.name}
                      </Link>
                      {c.status === "scheduled" ? " (scheduled)" : " (draft)"}
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </div>
        </div>
      </Page>
    </>
  );
}
