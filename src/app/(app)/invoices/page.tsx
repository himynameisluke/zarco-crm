import type { Metadata } from "next";
import Link from "next/link";
import { Download, Receipt, X } from "lucide-react";
import { and, eq } from "drizzle-orm";

import { EmptyState } from "@/components/empty-state";
import { InvoiceTable } from "@/components/finance/invoice-table";
import { SearchFilter } from "@/components/kit/list-filters";
import { Page, Section } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { StatStrip } from "@/components/kit/stat-strip";
import { SyncNotice } from "@/components/licensing/sync-notice";
import { Topbar } from "@/components/nav/topbar";
import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { otherCurrencies, poundsOf } from "@/lib/deals/totals";
import { AGES, type InvoiceFigures } from "@/lib/finance/figures";
import { getInvoiceFigures, INVOICE_VIEWS, isInvoiceSort, listInvoices, type InvoiceSort } from "@/lib/finance/queries";
import { formatMoney, formatMoneyExact } from "@/lib/format";
import { isUuid, oneParam } from "@/lib/ids";
import { getIntegration } from "@/lib/integrations/store";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Invoices" };

const PAGE_SIZE = 50;
const KEYS = ["view", "q", "age", "company", "sort", "dir"] as const;
type Params = Partial<Record<(typeof KEYS)[number] | "page", string | string[]>>;

const count = (n: number) => `${n.toLocaleString("en-GB")} invoice${n === 1 ? "" : "s"}`;

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const workspace = await requireCurrentWorkspace();
  const raw = await searchParams;
  const params = Object.fromEntries(KEYS.map((k) => [k, oneParam(raw[k])?.trim() || undefined]));
  const view = INVOICE_VIEWS.find((v) => v.id === params.view)?.id ?? "all";
  const page = parsePage(oneParam(raw.page));
  const sort = isInvoiceSort(params.sort) ? params.sort : undefined;
  const companyId = isUuid(params.company) ? params.company : undefined;
  const filters = { view, q: params.q, age: params.age, companyId, sort, dir: params.dir };

  const [integration, figures, { rows, total }, [company]] = await Promise.all([
    getIntegration(workspace.id, "licensing"),
    getInvoiceFigures(workspace.id, companyId),
    listInvoices(workspace.id, filters, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    companyId
      ? db
          .select({ name: organizations.name })
          .from(organizations)
          .where(and(eq(organizations.id, companyId), eq(organizations.workspaceId, workspace.id)))
      : [],
  ]);

  /** This page's address with some of its filters changed, from the first page again. */
  const hrefWith = (changes: Params) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, ...changes })) if (typeof value === "string") query.set(key, value);
    return query.size ? `/invoices?${query}` : "/invoices";
  };
  const filtered = Boolean(params.q || params.age || companyId || view !== "all" || page > 1);
  const empty = total === 0 && !filtered;
  /** Pounds, with any other currency and the number of invoices underneath. */
  const tile = ({ totals, count: n }: InvoiceFigures["owed"]) => ({
    value: formatMoney(poundsOf(totals)),
    hint: [otherCurrencies(totals) && `and ${otherCurrencies(totals)}`, count(n)].filter(Boolean).join(", "),
  });

  return (
    <>
      <Topbar
        crumbs={[{ icon: Receipt, label: "Invoices" }]}
        tabs={
          empty
            ? undefined
            : INVOICE_VIEWS.map((v) => ({
                ...v,
                href: hrefWith({ view: v.id === "all" ? undefined : v.id, age: undefined, sort: undefined, dir: undefined }),
                active: v.id === view,
              }))
        }
        actions={
          empty ? null : (
            <a href={hrefWith({}).replace("/invoices", "/invoices/export")} className="btn pointer-coarse:h-10">
              <Download size={15} aria-hidden /> Export
            </a>
          )
        }
      />
      <Page className="grid content-start gap-4">
        <SyncNotice workspaceId={workspace.id} hasData={!empty} />
        {empty ? (
          <Section>
            <EmptyState
              icon={Receipt}
              title="No invoices yet"
              description={
                integration?.hasSecret
                  ? "Invoices show up here within 15 minutes of being made in the licensing portal."
                  : "Invoices are copied from the licensing portal. Connect it, and what is owed, late and paid shows up here."
              }
              action={
                integration?.hasSecret ? null : (
                  <Link className="btn btn-primary" href="/settings/integrations">
                    Connect the licensing portal
                  </Link>
                )
              }
            />
          </Section>
        ) : (
          <>
            <StatStrip
              stats={[
                {
                  label: "Owed",
                  ...tile(figures.owed),
                  href: hrefWith({ view: "owed", age: undefined }),
                },
                {
                  label: "Overdue",
                  ...tile(figures.overdue),
                  href: hrefWith({ view: "overdue", age: undefined }),
                  tone: figures.overdue.count > 0 ? "crit" : undefined,
                },
                {
                  label: "Paid this month",
                  ...tile(figures.paidThisMonth),
                },
                {
                  label: "Average time to pay",
                  value: figures.averageDaysToPay === null ? "—" : `${figures.averageDaysToPay} days`,
                  hint: figures.averageDaysToPay === null ? "Nothing paid in a year" : "From sent to paid, over a year",
                },
              ]}
            />
            {figures.overdue.count > 0 ? (
              <Section title="How late" flush>
                <ul className="grid grid-cols-2 gap-px border-t border-line bg-line-soft sm:grid-cols-4">
                  {AGES.map((a) => {
                    const band = figures.ages[a.value];
                    const pounds = poundsOf(band.totals);
                    const share = pounds ? (pounds / poundsOf(figures.overdue.totals)) * 100 : 0;
                    const others = band.totals.filter((t) => t.currency !== "GBP");
                    return (
                      <li key={a.value} className="relative bg-surface px-4 py-3 hover:bg-canvas">
                        <Link
                          href={hrefWith({ view: "overdue", age: params.age === a.value ? undefined : a.value })}
                          aria-current={params.age === a.value ? "true" : undefined}
                          className="text-[13px] text-ink-3 after:absolute after:inset-0 aria-[current]:font-semibold aria-[current]:text-ink"
                        >
                          {a.label}
                        </Link>
                        <p className="t-num text-[16px] font-semibold">{formatMoneyExact(pounds)}</p>
                        {others.map((t) => (
                          <p key={t.currency} className="t-num text-[13px] font-semibold text-ink-2">
                            {formatMoneyExact(t.pence, t.currency)}
                          </p>
                        ))}
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
                          <div className="h-full rounded-full bg-crit" style={{ width: `${share}%` }} />
                        </div>
                        <p className="mt-1 text-[12.5px] text-ink-3">{count(band.count)}</p>
                      </li>
                    );
                  })}
                </ul>
              </Section>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <SearchFilter placeholder="Search invoices" />
              {company ? (
                <Link href={hrefWith({ company: undefined })} className="btn btn-sm pointer-coarse:h-10">
                  {company.name} <X size={13} aria-label="Show every company" />
                </Link>
              ) : null}
            </div>

            <Section flush>
              {rows.length === 0 ? (
                <EmptyState
                  title="Nothing matches"
                  description="Try another search, or clear the filters."
                  action={
                    <Link className="btn" href="/invoices">
                      Clear filters
                    </Link>
                  }
                />
              ) : (
                <>
                  <InvoiceTable
                    rows={rows}
                    sort={{
                      current: sort,
                      descending: params.dir === "desc",
                      hrefFor: (by: InvoiceSort) =>
                        hrefWith({ sort: by, dir: sort === by && params.dir !== "desc" ? "desc" : undefined }),
                    }}
                  />
                  <div className="px-4">
                    <Pagination
                      page={page}
                      pageSize={PAGE_SIZE}
                      total={total}
                      hrefFor={(to) => hrefWith({ page: to > 1 ? String(to) : undefined })}
                      noun="invoices"
                    />
                  </div>
                </>
              )}
            </Section>
          </>
        )}
      </Page>
    </>
  );
}
