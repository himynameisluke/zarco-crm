import type { Metadata } from "next";
import Link from "next/link";
import { Download, KeyRound } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { AccountStatus, CompanyLink, planNames } from "@/components/licensing/account-parts";
import { LinkCompany } from "@/components/licensing/link-company";
import { AccountTaskButton, GrowthDealButton } from "@/components/licensing/next-steps";
import { SyncButton } from "@/components/licensing/sync-button";
import { SyncNotice } from "@/components/licensing/sync-notice";
import { UsageBar } from "@/components/licensing/usage-bar";
import { Topbar } from "@/components/nav/topbar";
import { businessDateString } from "@/lib/dates/business";
import { formatAgo, formatDateShort, formatMoney } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { getIntegration } from "@/lib/integrations/store";
import { suggestedTask } from "@/lib/licensing/attention";
import { productLabel } from "@/lib/licensing/labels";
import {
  ACCOUNT_SORTS,
  accountsNeedingAttention,
  licenceTotals,
  listAccounts,
  suggestionsFor,
  type AttentionRow,
} from "@/lib/licensing/queries";
import { lastSeen } from "@/lib/licensing/rules";
import { addDays } from "@/lib/renewals/dates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

export const metadata: Metadata = { title: "Licences" };

const PAGE_SIZE = 50;
const n = (count: number) => count.toLocaleString("en-GB");

const SHOWN_AT_ONCE = 6;
/** The rest are found with the filters. A list this long is not read to the end. */
const SHOWN_AT_MOST = 30;
const KEYS = ["q", "status", "usage", "link", "sort"] as const;
type Params = Partial<Record<(typeof KEYS)[number] | "page", string | string[]>>;

export default async function LicencesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const workspace = await requireCurrentWorkspace();
  const raw = await searchParams;
  const filters = Object.fromEntries(KEYS.map((k) => [k, oneParam(raw[k])?.trim() || undefined]));
  const page = parsePage(oneParam(raw.page));
  const filtered = KEYS.some((k) => k !== "sort" && filters[k]) || page > 1;

  const [totals, attention, { rows, total }, members, integration] = await Promise.all([
    licenceTotals(workspace.id),
    // Only shown above the whole list, and it reads every account.
    filtered ? [] : accountsNeedingAttention(workspace.id),
    listAccounts(workspace.id, filters, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    getWorkspaceMembers(workspace.id),
    getIntegration(workspace.id, "licensing"),
  ]);
  const suggestions = await suggestionsFor(workspace.id, rows.map((r) => r.account));

  const query = new URLSearchParams(Object.entries(filters).flatMap(([k, v]) => (v ? [[k, v]] : [])));
  const hrefFor = (to: number) => {
    const next = new URLSearchParams(query);
    if (to > 1) next.set("page", String(to));
    return next.size ? `/licences?${next}` : "/licences";
  };
  const empty = total === 0 && !filtered;

  return (
    <>
      <Topbar
        crumbs={[{ icon: KeyRound, label: "Licences" }]}
        actions={
          empty ? null : (
            <>
              {integration?.hasSecret ? <SyncButton /> : null}
              <a href={`/licences/export?${query}`} className="btn pointer-coarse:h-10">
                <Download size={15} aria-hidden /> Export
              </a>
            </>
          )
        }
      />
      <Page className="grid content-start gap-4">
        <SyncNotice workspaceId={workspace.id} hasData={!empty} />
        {empty ? (
          <Section>
            <EmptyState
              icon={KeyRound}
              title={integration?.hasSecret ? "The portal has no accounts yet" : "Connect the licensing portal"}
              description={
                integration?.hasSecret
                  ? "Accounts show up here within 15 minutes of being added to the portal."
                  : "See what every customer is licensed for, how much they use and what needs attention, without leaving the CRM."
              }
              action={
                integration?.hasSecret ? (
                  <SyncButton />
                ) : (
                  <Link className="btn btn-primary" href="/settings/integrations">
                    Connect it
                  </Link>
                )
              }
            />
          </Section>
        ) : (
          <>
            <StatStrip
              stats={[
                { label: "Accounts", value: n(totals.accounts), hint: totals.trials ? `${totals.trials} on trial` : undefined },
                { label: "Licences a year", value: formatMoney(Math.round(totals.arrPence / 100) * 100), hint: "From active accounts" },
                {
                  label: "At or over a limit",
                  value: n(totals.over),
                  hint: totals.near ? `${n(totals.near)} more nearly there` : undefined,
                  href: "/licences?usage=over",
                  tone: totals.over ? "crit" : undefined,
                },
                {
                  label: "Suspended",
                  value: n(totals.suspended),
                  href: "/licences?status=suspended",
                  tone: totals.suspended ? "crit" : undefined,
                },
                {
                  label: "No company yet",
                  value: n(totals.unlinked),
                  hint: totals.unlinked ? "Link them to see them in the CRM" : undefined,
                  href: "/licences?link=none",
                  tone: totals.unlinked ? "warn" : undefined,
                },
              ]}
            />

            {attention.length > 0 ? (
              <Attention rows={attention} members={members} userId={workspace.userId} />
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <SearchFilter placeholder="Search accounts" />
              <SelectFilter
                param="status"
                label="State"
                anyLabel="Any state"
                options={[
                  { value: "active", label: "Active" },
                  { value: "trial", label: "Trial" },
                  { value: "suspended", label: "Suspended" },
                  { value: "offboarded", label: "Closed" },
                  { value: "gone", label: "Gone from the portal" },
                ]}
              />
              <SelectFilter
                param="usage"
                label="Usage"
                anyLabel="Any usage"
                options={[
                  { value: "over", label: "At or over a limit" },
                  { value: "near", label: "Nearly full" },
                  { value: "ok", label: "Within limits" },
                ]}
              />
              <SelectFilter
                param="link"
                label="Company"
                anyLabel="Linked or not"
                options={[{ value: "none", label: "No company yet" }]}
              />
              <SelectFilter
                param="sort"
                label="Sort by"
                anyLabel="Sort by name"
                options={ACCOUNT_SORTS.filter((s) => s.value !== "name").map((s) => ({ value: s.value, label: `Sort by ${s.label.toLowerCase()}` }))}
              />
            </div>

            <Section flush>
              {rows.length === 0 ? (
                <EmptyState
                  title="Nothing matches"
                  description="Try another search, or clear the filters."
                  action={
                    <Link className="btn" href="/licences">
                      Clear filters
                    </Link>
                  }
                />
              ) : (
                <>
                  <TableWrap>
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Account</th>
                          <th className="hidden md:table-cell">Company</th>
                          <th>Usage</th>
                          <th className="hidden sm:table-cell">State</th>
                          <th className="hidden text-right lg:table-cell">A year</th>
                          <th className="hidden lg:table-cell">Renews</th>
                          <th className="hidden xl:table-cell">Last seen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(({ account, company }) => {
                          const link = (
                            <LinkCompany account={account} suggestions={suggestions.get(account.id) ?? []} />
                          );
                          return (
                            <tr key={account.id}>
                              <td>
                                <Link href={`/licences/${account.id}`} className="link [overflow-wrap:anywhere]">
                                  {account.name}
                                </Link>
                                <span className="block text-[13px] text-ink-3">
                                  {planNames(account) || (account.parentExternalId ? "Through its MSP" : "No plan")}
                                </span>
                                {/* On a phone the columns to the right are not there, so what matters is here. */}
                                <span className="mt-1 flex flex-wrap items-center gap-2 sm:hidden">
                                  <AccountStatus account={account} />
                                </span>
                                {company ? null : <span className="mt-1 block md:hidden">{link}</span>}
                              </td>
                              <td className="hidden md:table-cell">{company ? <CompanyLink company={company} /> : link}</td>
                              <td>
                                <div className="grid gap-2">
                                  {account.products.map((p) => (
                                    <UsageBar key={`${p.product}:${p.metric}`} product={p} />
                                  ))}
                                  {account.products.length === 0 ? <span className="text-ink-3">No products</span> : null}
                                </div>
                              </td>
                              <td className="hidden sm:table-cell">
                                <AccountStatus account={account} />
                              </td>
                              <td className="t-num hidden text-right whitespace-nowrap lg:table-cell">
                                {account.arrPence ? formatMoney(account.arrPence) : "—"}
                              </td>
                              <td className="hidden whitespace-nowrap lg:table-cell">{formatDateShort(account.renewsAt)}</td>
                              <td className="hidden whitespace-nowrap xl:table-cell">{formatAgo(lastSeen(account))}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableWrap>
                  <div className="px-4">
                    <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={hrefFor} noun="accounts" />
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

type Member = { id: string; name: string };

function Attention({ rows, members, userId }: { rows: AttentionRow[]; members: Member[]; userId: string }) {
  const first = rows.slice(0, SHOWN_AT_ONCE);
  const rest = rows.slice(SHOWN_AT_ONCE, SHOWN_AT_MOST);
  const unseen = rows.length - first.length - rest.length;
  const list = (some: AttentionRow[]) => (
    <ul className="divide-y divide-line border-t border-line">
      {some.map((r) => (
        <AttentionItem key={r.account.id} row={r} members={members} userId={userId} />
      ))}
    </ul>
  );
  return (
    <Section title="Needs attention" description="The most urgent first." flush>
      {list(first)}
      {rest.length > 0 ? (
        <details className="group border-t border-line">
          <summary className="link px-4 py-3 group-open:hidden">Show {rest.length} more</summary>
          {list(rest)}
          {unseen > 0 ? (
            <p className="border-t border-line px-4 py-3 text-ink-3">
              And {n(unseen)} more, which you can find with the filters below.
            </p>
          ) : null}
        </details>
      ) : null}
    </Section>
  );
}

function AttentionItem({ row, members, userId }: { row: AttentionRow; members: Member[]; userId: string }) {
  const { account, company, reasons, growthDealId } = row;
  const today = businessDateString();
  const full = reasons.find((r) => r.kind === "near" || r.kind === "reached");
  const product = account.products.find((p) => p.state !== "ok");
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-72">
        <p>
          <Link href={`/licences/${account.id}`} className="link [overflow-wrap:anywhere]">
            {account.name}
          </Link>
          {company && company.name !== account.name ? <span className="text-ink-3"> ({company.name})</span> : null}
        </p>
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
          {reasons.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Pill tone={r.tone}>{r.label}</Pill>
              {r.detail ? <span className="text-[13px] text-ink-3">{r.detail}</span> : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        {company && full ? (
          <GrowthDealButton
            accountId={account.id}
            openDealId={growthDealId}
            suggestedName={`${company.name}: more ${product ? productLabel(product.product) : "licences"}`}
            paysNow={account.arrPence ? `${formatMoney(account.arrPence)} a year` : null}
            closeDate={addDays(today, 30)}
          />
        ) : null}
        <AccountTaskButton
          accountId={account.id}
          suggestedTitle={suggestedTask(account.name, reasons[0])}
          dueOn={addDays(today, 1)}
          members={members}
          userId={userId}
        />
      </div>
    </li>
  );
}
