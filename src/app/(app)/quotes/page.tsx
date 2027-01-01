import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDown, ArrowUp, Download, FileText, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { formatDateShort, formatMoney, formatMoneyExact } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { isFiltered, QUOTE_PERIODS, readQuoteFilters, readQuoteSort, type QuoteSort } from "@/lib/quotes/list-params";
import { awaitingAnswer, listQuotes, sumQuotes, type QuoteGroup, type QuoteRow } from "@/lib/quotes/queries";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, QUOTE_STATUSES } from "@/lib/quotes/status";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Quotes" };

const PAGE_SIZE = 50;

/** "£1,200 + €500": one figure for each currency, since they cannot be added together. */
const sumOf = ({ money }: QuoteGroup) =>
  money.map(({ currency, pence }) => formatMoney(pence, currency)).join(" + ") || formatMoney(0);

const quotesCount = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "quote" : "quotes"}`;

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const filters = readQuoteFilters(params);
  const sort = readQuoteSort(params.sort);
  const page = parsePage(oneParam(params.page));

  const [rows, matching, drafts, waiting, accepted, expired, members] = await Promise.all([
    listQuotes(workspace.id, filters, { sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    sumQuotes(workspace.id, filters),
    sumQuotes(workspace.id, { status: "draft" }),
    sumQuotes(workspace.id, {}, awaitingAnswer()),
    sumQuotes(workspace.id, { status: "accepted" }),
    sumQuotes(workspace.id, { status: "expired" }),
    getWorkspaceMembers(workspace.id),
  ]);

  const hrefWith = (changes: Record<string, string | null>, path = "/quotes") => {
    const query = new URLSearchParams();
    for (const name of ["q", "status", "owner", "period", "sort"]) {
      const value = oneParam(params[name]);
      if (value) query.set(name, value);
    }
    for (const [name, value] of Object.entries(changes)) {
      if (value) query.set(name, value);
      else query.delete(name);
    }
    return query.size > 0 ? `${path}?${query}` : path;
  };
  // A page past the end, from an old link or a narrower filter.
  if (rows.length === 0 && matching.count > 0) redirect(hrefWith({}));

  const nothingYet = matching.count === 0 && !isFiltered(filters);
  const newQuote = (
    <Link href="/quotes/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New quote
    </Link>
  );

  return (
    <>
      <Topbar
        crumbs={[{ label: "Quotes" }]}
        actions={
          nothingYet ? null : (
            <>
              <a href={hrefWith({}, "/quotes/export")} className="btn" download>
                <Download size={15} aria-hidden />
                Export
              </a>
              {newQuote}
            </>
          )
        }
      />
      <Page>
        {nothingYet ? (
          <div className="card">
            <EmptyState
              icon={FileText}
              title="No quotes yet"
              description="Write one, send it, and the client can read and accept it online."
              action={newQuote}
            />
          </div>
        ) : (
          <>
            <StatStrip
              className="mb-4"
              stats={[
                { label: "Waiting for an answer", value: sumOf(waiting), hint: quotesCount(waiting.count) },
                {
                  label: "Accepted",
                  value: sumOf(accepted),
                  hint: quotesCount(accepted.count),
                  href: "/quotes?status=accepted",
                },
                { label: "Drafts", value: sumOf(drafts), hint: quotesCount(drafts.count), href: "/quotes?status=draft" },
                {
                  label: "Expired",
                  value: sumOf(expired),
                  hint: quotesCount(expired.count),
                  href: "/quotes?status=expired",
                },
              ]}
            />
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchFilter placeholder="Number, company or deal" />
              <SelectFilter
                param="status"
                label="Status"
                anyLabel="Any status"
                options={QUOTE_STATUSES.map((value) => ({ value, label: QUOTE_STATUS_LABEL[value] }))}
              />
              <SelectFilter
                param="owner"
                label="Written by"
                anyLabel="Written by anyone"
                options={members.map((m) => ({ value: m.id, label: m.name }))}
              />
              <SelectFilter param="period" label="Written" anyLabel="Any time" options={[...QUOTE_PERIODS]} />
              {isFiltered(filters) ? (
                <Link href="/quotes" className="btn btn-ghost">
                  Clear
                </Link>
              ) : null}
            </div>

            {rows.length === 0 ? (
              <div className="card">
                <EmptyState
                  icon={FileText}
                  title="No quotes match"
                  description="Try a different search, or clear the filters."
                  action={
                    <Link href="/quotes" className="btn">
                      Clear filters
                    </Link>
                  }
                />
              </div>
            ) : (
              <>
                <div className="card overflow-hidden max-md:hidden">
                  <TableWrap>
                    <QuoteTable rows={rows} sort={sort} hrefFor={(value) => hrefWith({ sort: value })} />
                  </TableWrap>
                </div>
                <ul className="grid gap-2 md:hidden">
                  {rows.map((quote) => (
                    <QuoteCard key={quote.id} quote={quote} />
                  ))}
                </ul>
                <p className="t-num px-1 pt-3 text-[13px] text-ink-3">
                  {isFiltered(filters) ? "These quotes" : "All quotes"} come to {sumOf(matching)}, VAT included.
                </p>
                <Pagination
                  page={page}
                  pageSize={PAGE_SIZE}
                  total={matching.count}
                  noun={matching.count === 1 ? "quote" : "quotes"}
                  hrefFor={(n) => hrefWith({ page: String(n) })}
                />
              </>
            )}
          </>
        )}
      </Page>
    </>
  );
}

/** The date that matters most for a quote where it is now. */
function latestEvent(quote: QuoteRow): string {
  if (quote.acceptedAt) return `Accepted ${formatDateShort(quote.acceptedAt)}`;
  // Quotes declined before the date was kept have none.
  if (quote.status === "declined") {
    return quote.declinedAt ? `Declined ${formatDateShort(quote.declinedAt)}` : "Declined";
  }
  if (quote.viewedAt) return `Opened ${formatDateShort(quote.viewedAt)}`;
  if (quote.sentAt) return `Sent ${formatDateShort(quote.sentAt)}`;
  return `Written ${formatDateShort(quote.createdAt)}`;
}

function QuoteTable({
  rows,
  sort,
  hrefFor,
}: {
  rows: QuoteRow[];
  sort: QuoteSort;
  hrefFor: (sort: string) => string;
}) {
  const heading = (by: QuoteSort["by"], label: string, className = "") => {
    const current = sort.by === by;
    const first = by === "number" || by === "company" ? "asc" : "desc";
    const next = current ? (sort.direction === "asc" ? "desc" : "asc") : first;
    const Arrow = sort.direction === "asc" ? ArrowUp : ArrowDown;
    return (
      <th
        className={className}
        aria-sort={current ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      >
        <Link href={hrefFor(`${by}-${next}`)} className="inline-flex items-center gap-1 hover:text-ink">
          {label}
          {current ? <Arrow size={13} aria-hidden /> : null}
        </Link>
      </th>
    );
  };

  return (
    <table className="tbl table-fixed">
      <thead>
        <tr>
          {heading("number", "Number", "w-28")}
          {heading("company", "Company")}
          <th>Deal</th>
          <th className="w-28">Status</th>
          {heading("total", "Total", "w-36 text-right!")}
          {heading("valid", "Valid until", "w-32")}
          <th className="w-52 max-xl:hidden">Latest</th>
          <th className="w-32 max-[1400px]:hidden">Written by</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((quote) => (
          <tr key={quote.id}>
            <td>
              <Link href={`/quotes/${quote.id}`} className="link t-num">
                {quote.quoteNumber}
              </Link>
            </td>
            <td>
              <span className="block truncate" title={quote.company}>
                {quote.company}
              </span>
              {quote.contact ? (
                <span className="block truncate text-[12.5px] text-ink-3">{quote.contact}</span>
              ) : null}
            </td>
            <td>
              <span className="block truncate" title={quote.deal}>
                {quote.deal}
              </span>
            </td>
            <td>
              <Pill tone={QUOTE_STATUS_TONE[quote.status]}>{QUOTE_STATUS_LABEL[quote.status]}</Pill>
            </td>
            <td className="t-num text-right">{formatMoneyExact(quote.totalPence, quote.currency)}</td>
            <td className="t-num">{formatDateShort(quote.validUntil)}</td>
            <td className="t-num whitespace-nowrap text-ink-3! max-xl:hidden">{latestEvent(quote)}</td>
            <td className="truncate max-[1400px]:hidden">{quote.owner ?? "Someone who has left"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function QuoteCard({ quote }: { quote: QuoteRow }) {
  return (
    <li className="card relative p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/quotes/${quote.id}`} className="font-semibold after:absolute after:inset-0">
            {quote.quoteNumber}
          </Link>
          <p className="truncate">{quote.company}</p>
          <p className="truncate text-[12.5px] text-ink-3">{quote.deal}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="t-num font-semibold">{formatMoneyExact(quote.totalPence, quote.currency)}</p>
          <Pill tone={QUOTE_STATUS_TONE[quote.status]} className="mt-1">
            {QUOTE_STATUS_LABEL[quote.status]}
          </Pill>
        </div>
      </div>
      <p className="t-num mt-2 text-[12.5px] text-ink-3">{latestEvent(quote)}</p>
    </li>
  );
}
