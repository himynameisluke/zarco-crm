import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus, RefreshCw } from "lucide-react";

import { DEAL_STAGE_LABELS } from "@/app/(app)/deals/schema";
import { EmptyState } from "@/components/empty-state";
import { SearchFilter, SelectFilter } from "@/components/kit/list-filters";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { LapseButton, RenewalDealButton, RenewButton } from "@/components/renewals/renewal-actions";
import { daysUntil } from "@/lib/dates/business";
import { formatTotals, inWhole, otherCurrencies } from "@/lib/deals/totals";
import { formVersion } from "@/lib/forms";
import { formatDateShort, formatMoney } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { inDays, nextTerm } from "@/lib/renewals/dates";
import { getEndedContracts, getRenewals, type RenewalRow } from "@/lib/renewals/queries";
import type { RenewalBand } from "@/lib/renewals/rules";
import { getRecurringRevenue } from "@/lib/reports/recurring";
import { contractYearlyPence, type ContractTerm } from "@/lib/reports/recurring-figures";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { setContractStatus } from "./actions";
import { contractStatus, CONTRACT_STATUS, PER_PERIOD } from "./schema";

export const metadata: Metadata = { title: "Renewals" };

const PAGE_SIZE = 50;
type Params = Partial<Record<"view" | "q" | "type" | "owner" | "status" | "page", string | string[]>>;

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const view = oneParam(params.view) === "ended" ? "ended" : "running";
  const page = parsePage(oneParam(params.page));

  const query = new URLSearchParams();
  for (const key of ["view", "q", "type", "owner", "status"] as const) {
    const value = oneParam(params[key]);
    if (value) query.set(key, value);
  }
  const hrefFor = (to: number) => {
    const next = new URLSearchParams(query);
    if (to > 1) next.set("page", String(to));
    return `/renewals?${next}`;
  };

  return (
    <>
      <Topbar
        crumbs={[{ icon: RefreshCw, label: "Renewals" }]}
        tabs={[
          { id: "running", label: "Running now", href: "/renewals", active: view === "running" },
          { id: "ended", label: "Ended", href: "/renewals?view=ended", active: view === "ended" },
        ]}
        actions={
          <>
            <a href={`/renewals/export?${query}`} className="btn pointer-coarse:h-10">
              <Download size={15} aria-hidden /> Export
            </a>
            <Link href="/renewals/new" className="btn btn-primary pointer-coarse:h-10">
              <Plus size={15} aria-hidden /> New contract
            </Link>
          </>
        }
      />
      <Page className="grid content-start gap-4">
        {view === "ended" ? (
          <Ended workspaceId={workspace.id} params={params} page={page} hrefFor={hrefFor} />
        ) : (
          <Running workspaceId={workspace.id} params={params} page={page} hrefFor={hrefFor} />
        )}
      </Page>
    </>
  );
}

type ViewProps = { workspaceId: string; params: Params; page: number; hrefFor: (page: number) => string };

async function Running({ workspaceId, params, page, hrefFor }: ViewProps) {
  const settings = await getWorkspaceSettings(workspaceId);
  const notice = settings.renewalNoticeDays;
  const type = oneParam(params.type);
  const filters = {
    q: oneParam(params.q)?.trim(),
    kind: type === "contract" || type === "licence" ? (type as "contract" | "licence") : undefined,
    ownerId: oneParam(params.owner),
  };
  const filtered = Boolean(filters.q || filters.kind || filters.ownerId);
  const [revenue, rows, members] = await Promise.all([
    getRecurringRevenue(workspaceId),
    getRenewals(workspaceId, notice, filters),
    getWorkspaceMembers(workspaceId),
  ]);

  const decide = rows.filter((r) => r.band === "ended");
  const coming = GROUPS.flatMap((band) => rows.filter((r) => r.band === band));
  const shown = coming.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const others = otherCurrencies(inWhole(revenue.arr));

  if (rows.length === 0 && !filtered) {
    return (
      <Section>
        <EmptyState
          icon={RefreshCw}
          title="Nothing to renew yet"
          description="Add a contract and you will be told before it ends. Licences from the licensing portal show up here too, once it is connected."
          action={
            <Link className="btn" href="/settings/integrations">
              Connect the licensing portal
            </Link>
          }
        />
      </Section>
    );
  }

  return (
    <>
      <StatStrip
        stats={[
          {
            label: "Recurring revenue a year",
            value: formatMoney(Math.round(revenue.arrPence / 100) * 100),
            hint: others ? `and ${others}` : `${formatMoney(Math.round(revenue.mrrPence / 100) * 100)} a month`,
          },
          {
            label: `Ending in the next ${notice} days`,
            value: revenue.endingSoon,
            hint: revenue.endingSoon ? `${formatTotals(inWhole(revenue.endingSoonArr))} a year` : "Nothing due",
          },
          {
            label: "Renewed this quarter",
            value: revenue.renewedThisQuarter,
            hint: "Contracts that started a new term",
          },
          {
            label: "Lapsed this quarter",
            value: revenue.lapsedThisQuarter,
            hint: "Contracts nobody renewed",
          },
          ...(revenue.suspendedArrPence
            ? [
                {
                  label: "Suspended",
                  value: formatMoney(Math.round(revenue.suspendedArrPence / 100) * 100),
                  hint: "A year, left out of the total",
                },
              ]
            : []),
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchFilter placeholder="Search by name or company" />
        <SelectFilter
          param="type"
          label="Type"
          anyLabel="Contracts and licences"
          options={[
            { value: "contract", label: "Contracts" },
            { value: "licence", label: "Licences" },
          ]}
        />
        <SelectFilter
          param="owner"
          label="Owner"
          anyLabel="Any owner"
          options={members.map((m) => ({ value: m.id, label: m.name }))}
        />
      </div>

      {decide.length > 0 ? (
        <Section
          title="Needs a decision"
          description="These have ended and nothing has happened since. They are not counted in recurring revenue."
          flush
        >
          <ul className="divide-y divide-line border-t border-line">
            {decide.map((r) => (
              <Decision key={r.key} row={r} />
            ))}
          </ul>
        </Section>
      ) : null}

      {coming.length > 0 ? (
        <Section title="By when they end or renew" flush>
          <RenewalsTable rows={shown} notice={notice} />
          <div className="px-4">
            <Pagination page={page} pageSize={PAGE_SIZE} total={coming.length} hrefFor={hrefFor} noun="contracts and licences" />
          </div>
        </Section>
      ) : decide.length === 0 ? (
        <Section>
          <EmptyState
            title="Nothing matches"
            description="Try another name, or clear the filters."
            action={
              <Link className="btn" href="/renewals">
                Clear filters
              </Link>
            }
          />
        </Section>
      ) : null}
    </>
  );
}

const price = (r: RenewalRow) => {
  const term = r.running ?? r.contract;
  if (term) {
    if (!term.valuePence) return "No price";
    return `${formatMoney(term.valuePence, term.currency)} ${PER_PERIOD[term.billingPeriod]}`;
  }
  return r.licence ? `${formatMoney(r.licence.pricePence)} ${PER_PERIOD[r.licence.interval]}` : "";
};

function Decision({ row }: { row: RenewalRow }) {
  const { contract } = row;
  const late = -daysUntil(row.endsOn);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <Link href={row.href} className="link [overflow-wrap:anywhere]">
          {row.name}
        </Link>
        <p className="text-[13px] text-ink-3">
          {row.company ? `${row.company.name}. ` : ""}Ended {formatDateShort(row.endsOn)}, {late} day{late === 1 ? "" : "s"} ago.{" "}
          {price(row)}.
          {row.deal ? (
            <>
              {" "}
              <Link className="link" href={`/deals/${row.deal.id}`}>
                Renewal deal: {DEAL_STAGE_LABELS[row.deal.stage].toLowerCase()}
              </Link>
            </>
          ) : null}
        </p>
      </div>
      {contract && contract.billingPeriod !== "one_off" ? (
        <div className="flex flex-wrap gap-2">
          <RenewButton
            contract={{ ...contract, version: formVersion(contract.updatedAt) }}
            next={nextTerm({ start: contract.startDate, end: contract.endDate })}
            deal={row.deal}
            className="btn btn-sm"
          />
          {row.deal ? null : <RenewalDealButton contract={contract} className="btn btn-sm" />}
          <LapseButton
            action={setContractStatus.bind(null, contract.id, "active", "lapsed")}
            name={contract.name}
            className="btn btn-sm btn-ghost"
          />
        </div>
      ) : null}
    </li>
  );
}

/** In the order the table shows them, after what has ended. */
const GROUPS = ["soon", "notice", "later", "one-off", "rolling"] as const;

function bandLabel(band: RenewalBand, notice: number): string {
  if (band === "rolling") return "Renews by itself";
  if (band === "one-off") return "One-off work";
  if (band === "soon") return "In the next 30 days";
  return band === "notice" ? `31 to ${notice} days` : notice > 30 ? `After ${notice} days` : "After 30 days";
}

function RenewalsTable({ rows, notice }: { rows: RenewalRow[]; notice: number }) {
  return (
    <TableWrap className="border-t border-line">
      <table className="tbl">
        <thead>
          <tr>
            <th>What</th>
            <th>Ends or renews</th>
            <th className="hidden md:table-cell">What happens then</th>
            <th className="hidden text-right sm:table-cell">Price</th>
            <th className="text-right">A year</th>
          </tr>
        </thead>
        {GROUPS.map((band) => {
          const mine = rows.filter((r) => r.band === band);
          if (mine.length === 0) return null;
          return (
            <tbody key={band}>
              <tr>
                <th colSpan={5} scope="colgroup" className="border-b border-line bg-canvas px-[14px] py-1.5 text-left text-[12.5px] font-semibold text-ink-3">
                  {bandLabel(band, notice)}
                </th>
              </tr>
              {mine.map((r) => (
                <tr key={r.key}>
                  <td className="min-w-36">
                    <Link href={r.href} className="link [overflow-wrap:anywhere]">
                      {r.name}
                    </Link>
                    <span className="block text-[13px] text-ink-3">
                      {r.company?.name ?? "No company"}
                      {r.kind === "licence" ? ", licence" : ""}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {formatDateShort(r.endsOn)}
                    <span className="block text-[13px] text-ink-3">{endsWhen(r.endsOn)}</span>
                  </td>
                  <td className="hidden md:table-cell">
                    <WhatNext row={r} />
                  </td>
                  <td className="t-num hidden text-right whitespace-nowrap sm:table-cell">{price(r)}</td>
                  <td className="t-num text-right sm:whitespace-nowrap">
                    <Yearly row={r} />
                  </td>
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </TableWrap>
  );
}

/** Only what moves on by itself is listed after its end date, until the next run of the job. */
function endsWhen(date: string): string {
  const days = daysUntil(date);
  return days < 0 ? "Moving on shortly" : inDays(days);
}

function WhatNext({ row }: { row: RenewalRow }) {
  if (row.standing === "one-off") return <span className="text-ink-3">The work finishes</span>;
  if (row.deal?.stage === "won" && row.contract) {
    return (
      <Link className="link" href={`/renewals/${row.contract.id}?renew=1`}>
        Renewal deal won: renew it
      </Link>
    );
  }
  if (row.deal) {
    return (
      <Link className="link" href={`/deals/${row.deal.id}`}>
        Renewal deal: {DEAL_STAGE_LABELS[row.deal.stage].toLowerCase()}
      </Link>
    );
  }
  if (row.band === "rolling") return <span className="text-ink-2">Starts its next term</span>;
  if (row.kind === "licence") return <span className="text-ink-2">Renewed in the licensing portal</span>;
  return row.waiting ? <Pill tone="warn">Nobody has started</Pill> : <span className="text-ink-3">Needs renewing</span>;
}

/** What changes when a contract that has been renewed early moves on to its new term. */
function newPrice(next: ContractTerm, now: ContractTerm): string {
  const yearly = contractYearlyPence(next);
  const same = yearly === contractYearlyPence(now) && next.currency === now.currency;
  return same ? "renewed" : `${formatMoney(yearly, next.currency)} from ${formatDateShort(next.startDate)}`;
}

/** What it adds to the total, and why when that is not its own price. */
function Yearly({ row }: { row: RenewalRow }) {
  const note = (text: string) => <span className="block text-[13px] text-ink-3">{text}</span>;
  if (row.standing === "one-off") return <span className="text-ink-3">—</span>;
  if (row.standing === "not-started") return note("not started yet");
  if (row.standing === "suspended") return note("suspended, not counted");
  if (!row.countedPence) return note("no price yet");
  return (
    <>
      {formatMoney(row.countedPence, row.standing === "in-licence" ? "GBP" : row.currency)}
      {row.standing === "in-licence" ? note("once, with its licence") : null}
      {row.standing === "counted" && row.running && row.contract ? note(newPrice(row.contract, row.running)) : null}
    </>
  );
}

async function Ended({ workspaceId, params, page, hrefFor }: ViewProps) {
  const filters = { q: oneParam(params.q)?.trim(), status: oneParam(params.status) };
  const { rows, total } = await getEndedContracts(workspaceId, filters, {
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchFilter placeholder="Search by name or company" />
        <SelectFilter
          param="status"
          label="How it ended"
          anyLabel="However it ended"
          options={(["renewed", "lapsed", "cancelled"] as const).map((s) => ({ value: s, label: CONTRACT_STATUS[s].label }))}
        />
      </div>
      <Section flush>
        {rows.length === 0 ? (
          <EmptyState
            icon={RefreshCw}
            title={filters.q || filters.status || page > 1 ? "Nothing matches" : "No contract has ended"}
            description={
              filters.q || filters.status || page > 1
                ? "Try another name, or clear the filters."
                : "Contracts that lapse, finish or are cancelled are kept here."
            }
            action={
              filters.q || filters.status || page > 1 ? (
                <Link className="btn" href="/renewals?view=ended">
                  Clear filters
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <TableWrap>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Contract</th>
                    <th>How it ended</th>
                    <th className="hidden sm:table-cell">Term</th>
                    <th className="hidden text-right sm:table-cell">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const status = contractStatus(r);
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/renewals/${r.id}`} className="link [overflow-wrap:anywhere]">
                            {r.name}
                          </Link>
                          <span className="block text-[13px] text-ink-3">{r.companyName ?? "No company"}</span>
                        </td>
                        <td>
                          <Pill tone={status.tone}>{status.label}</Pill>
                          {r.statusChangedAt ? (
                            <span className="block text-[13px] text-ink-3">{formatDateShort(r.statusChangedAt)}</span>
                          ) : null}
                        </td>
                        <td className="hidden whitespace-nowrap sm:table-cell">
                          {formatDateShort(r.startDate)} to {formatDateShort(r.endDate)}
                        </td>
                        <td className="t-num hidden text-right whitespace-nowrap sm:table-cell">
                          {r.valuePence ? `${formatMoney(r.valuePence, r.currency)} ${PER_PERIOD[r.billingPeriod]}` : "No price"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
            <div className="px-4">
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={hrefFor} noun="contracts" />
            </div>
          </>
        )}
      </Section>
    </>
  );
}
