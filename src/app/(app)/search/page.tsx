import type { Metadata } from "next";
import Link from "next/link";
import { SearchX } from "lucide-react";

import { KIND_ICONS } from "@/components/command-palette/kind-icon";
import { EmptyState } from "@/components/empty-state";
import { SearchFilter } from "@/components/kit/list-filters";
import { Page, Section } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Topbar } from "@/components/nav/topbar";
import { oneParam } from "@/lib/ids";
import { countRecords, searchRecords } from "@/lib/search/query";
import { isRecordKind, KIND_LABELS, RECORD_KINDS, type RecordKind, type SearchHit } from "@/lib/search/records";
import { searchTerms } from "@/lib/search/text";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Search" };

const PER_KIND = 5;
const PAGE_SIZE = 50;

function searchHref(q: string, kind?: RecordKind, page = 1) {
  const params = new URLSearchParams({ q });
  if (kind) params.set("type", kind);
  if (page > 1) params.set("page", String(page));
  return `/search?${params}`;
}

/** Everything in the CRM that matches ?q=, or one kind of record with ?type=. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim().slice(0, 100) ?? "";
  const asked = oneParam(params.type);
  const kind = isRecordKind(asked) ? asked : undefined;
  const terms = searchTerms(q);

  if (!terms) {
    return (
      <Frame>
        <div className="card">
          <EmptyState
            title="What are you looking for?"
            description="Type a name, a company, a phone number, an email address, or the number of a quote or invoice."
          />
        </div>
      </Frame>
    );
  }

  const counts = await countRecords(workspace.id, terms);
  const total = RECORD_KINDS.reduce((sum, k) => sum + counts[k], 0);
  // A page past the end, from an old link, shows the last one.
  const pages = kind ? Math.max(1, Math.ceil(counts[kind] / PAGE_SIZE)) : 1;
  const page = Math.min(parsePage(oneParam(params.page)), pages);
  const groups = await searchRecords(
    workspace.id,
    terms,
    kind ? { kinds: [kind], limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE } : { limit: PER_KIND },
  );

  const tabs = [
    { id: "all", label: "Everything", href: searchHref(q), active: !kind, count: total },
    ...RECORD_KINDS.filter((k) => counts[k] > 0 || k === kind).map((k) => ({
      id: k,
      label: KIND_LABELS[k].many,
      href: searchHref(q, k),
      active: k === kind,
      count: counts[k],
    })),
  ];

  return (
    <Frame tabs={tabs}>
      {groups.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={SearchX}
            title={`${kind ? `No ${KIND_LABELS[kind].many.toLowerCase()} match` : "Nothing matches"} “${q}”`}
            description="Check the spelling, or try part of the name."
            action={
              kind && total > 0 ? (
                <Link href={searchHref(q)} className="btn">
                  Search everything
                </Link>
              ) : null
            }
          />
        </div>
      ) : null}
      {groups.map((group) => (
        <Section
          key={group.kind}
          title={KIND_LABELS[group.kind].many}
          flush
          action={
            !kind && group.total > group.hits.length ? (
              <Link href={searchHref(q, group.kind)} className="link text-[13px]">
                See all {group.total.toLocaleString("en-GB")}
              </Link>
            ) : null
          }
        >
          <ul className="border-t border-line-soft">
            {group.hits.map((hit) => (
              <Hit key={hit.id} hit={hit} />
            ))}
          </ul>
        </Section>
      ))}
      {kind && groups.length > 0 ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={counts[kind]}
          noun={counts[kind] === 1 ? KIND_LABELS[kind].one : KIND_LABELS[kind].many.toLowerCase()}
          hrefFor={(n) => searchHref(q, kind, n)}
        />
      ) : null}
    </Frame>
  );
}

function Frame({ tabs, children }: { tabs?: React.ComponentProps<typeof Topbar>["tabs"]; children: React.ReactNode }) {
  return (
    <>
      <Topbar crumbs={[{ label: "Search" }]} tabs={tabs} />
      <Page className="grid max-w-4xl content-start gap-4">
        <div className="*:sm:w-full">
          <SearchFilter placeholder="Search for anything" />
        </div>
        {children}
      </Page>
    </>
  );
}

function Hit({ hit }: { hit: SearchHit }) {
  const Icon = KIND_ICONS[hit.kind];
  return (
    <li className="border-b border-line-soft last:border-0">
      <Link href={hit.href} className="flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-sunken">
        <Icon size={16} className="shrink-0 text-ink-4" aria-hidden />
        <span className="grid min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
          <span className="truncate font-medium">{hit.title}</span>
          <span className="truncate text-[13px] text-ink-3">{hit.detail}</span>
        </span>
      </Link>
    </li>
  );
}
