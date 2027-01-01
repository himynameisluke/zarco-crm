import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { BarList } from "@/components/reports/bar-list";
import { ColumnChart } from "@/components/reports/column-chart";
import { PeriodPicker } from "@/components/reports/period-picker";
import { Report } from "@/components/reports/report";
import { requireUser } from "@/lib/auth";
import { businessDateString } from "@/lib/dates/business";
import { dealsHref, rangeParam, type DealFilters } from "@/lib/deals/filters";
import { getDeals } from "@/lib/deals/queries";
import { inWhole, otherCurrencies } from "@/lib/deals/totals";
import { formatMoney, formatMoneyExact } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import {
  byOwner,
  bySource,
  byStage,
  closedBetween,
  closedByBucket,
  forecast,
  funnel,
  reasonsLost,
  results,
  worth,
} from "@/lib/reports/metrics";
import { parsePeriod, periodBuckets } from "@/lib/reports/period";
import { getActivityByPerson, getStageMoves, type CountedActivity } from "@/lib/reports/queries";
import { getRecurringRevenue } from "@/lib/reports/recurring";
import { isClosed } from "@/lib/deals/transition";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { DEAL_STAGE_LABELS } from "../deals/schema";

export const metadata: Metadata = { title: "Reports" };

const count = (n: number, one = "deal", many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
/** An odd figure out takes the whole row on a phone, so that no square is left empty. */
const FILL_ROW = "max-sm:[&>*:last-child:nth-child(odd)]:col-span-2";

const percent = (share: number | null) => (share === null ? "—" : `${Math.round(share * 100)}%`);

const ACTIVITY_COLUMNS: [CountedActivity, string][] = [
  ["call", "Calls"],
  ["meeting", "Meetings"],
  ["email", "Emails"],
  ["note", "Notes"],
  ["task_completed", "Tasks done"],
  ["quote_sent", "Quotes sent"],
  ["status_change", "Deals moved"],
];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const today = businessDateString();
  const period = parsePeriod(
    { period: oneParam(params.period), from: oneParam(params.from), to: oneParam(params.to) },
    today,
  );

  const [all, moves, activity, members, recurring] = await Promise.all([
    getDeals(workspace.id),
    getStageMoves(workspace.id),
    getActivityByPerson(workspace.id, period),
    getWorkspaceMembers(workspace.id),
    getRecurringRevenue(workspace.id),
  ]);

  // Pounds and euros cannot share a bar, so the page is about one currency at a time.
  const used = new Map<string, number>();
  for (const d of all) used.set(d.currency, (used.get(d.currency) ?? 0) + 1);
  const currencies = [...used.keys()].sort((a, b) => (used.get(b) ?? 0) - (used.get(a) ?? 0));
  const asked = oneParam(params.currency);
  const currency = currencies.find((c) => c === asked) ?? (currencies.includes("GBP") ? "GBP" : (currencies[0] ?? "GBP"));
  const deals = all.filter((d) => d.currency === currency);
  const elsewhere = all.length - deals.length;
  const money = (pence: number) => formatMoney(pence, currency);
  const exact = (pence: number) => formatMoneyExact(pence, currency);
  const othersMonthly = otherCurrencies(inWhole(recurring.mrr));
  const othersYearly = otherCurrencies(inWhole(recurring.arr));

  const table = (filters: DealFilters) =>
    dealsHref({ ...filters, currency: currencies.length > 1 ? currency : undefined }, { view: "table" });
  const closing = rangeParam(period);

  const now = results(deals, period);
  const before = results(deals, period.previous);
  const won = closedBetween(deals, period, "won");
  const lost = closedBetween(deals, period, "lost");
  const wonWorth = worth(won).valuePence;
  const wonBefore = worth(closedBetween(deals, period.previous, "won")).valuePence;
  const decided = won.length + lost.length;

  const { unit, buckets } = periodBuckets(period);
  const closed = closedByBucket(deals, buckets);
  const best = closed.reduce((a, b) => (b.wonPence > a.wonPence ? b : a), closed[0]);

  const open = deals.filter((d) => !isClosed(d.stage));
  const pipe = worth(open);
  const ahead = forecast(deals, today);
  const overdue = ahead[0];
  const stages = byStage(deals);
  const owners = byOwner(deals);

  const added = deals.filter((d) => {
    const day = businessDateString(d.createdAt);
    return day >= period.from && day <= period.to;
  });
  const steps = funnel(added, moves);
  const wonOfAdded = steps.at(-1)?.reached ?? 0;
  const reasons = reasonsLost(lost);
  const sources = bySource(won, lost);
  const people = members
    .map((m) => ({ ...m, counts: activity.get(m.id) ?? {} }))
    .map((m) => ({ ...m, total: ACTIVITY_COLUMNS.reduce((sum, [type]) => sum + (m.counts[type] ?? 0), 0) }))
    .sort((a, b) => b.total - a.total);
  const allActivity = people.reduce((sum, p) => sum + p.total, 0);

  return (
    <>
      <Topbar crumbs={[{ label: "Reports" }]} />
      <Page className="space-y-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <PeriodPicker
            key={`${period.key}${period.from}${period.to}`}
            period={period.key}
            from={period.from}
            to={period.to}
            currencies={currencies}
            currency={currency}
          />
          <p className="text-[13px] text-ink-3">
            {period.label}, compared with {period.previous.label}
            {elsewhere > 0 ? `. ${count(elsewhere)} in other currencies left out.` : ""}
          </p>
        </div>

        <StatStrip
          className={FILL_ROW}
          stats={[
            {
              label: "Won",
              value: money(wonWorth),
              hint: `${count(won.length)}. ${wonBefore > 0 ? money(wonBefore) : "Nothing"} the period before.`,
              href: table({ stage: "won", close: closing }),
            },
            {
              label: "Lost",
              value: count(lost.length),
              hint: `Worth ${money(worth(lost).valuePence)}`,
              href: table({ stage: "lost", close: closing }),
            },
            {
              label: "Win rate",
              value: percent(now.winRate),
              hint:
                decided === 0
                  ? "Nothing decided yet"
                  : `${won.length} of ${decided} decided.${before.winRate === null ? "" : ` ${percent(before.winRate)} before.`}`,
              href: table({ stage: "closed", close: closing }),
            },
            {
              label: "Average deal won",
              value: now.averagePence === null ? "—" : money(Math.round(now.averagePence / 100) * 100),
              hint: now.won.unpriced > 0 ? `Leaves out ${now.won.unpriced} without a value` : "Of deals with a value",
              href: table({ stage: "won", close: closing }),
            },
            {
              label: "Days to win",
              value: now.daysToClose ?? "—",
              hint: "On average, from being added",
              href: table({ stage: "won", close: closing }),
            },
          ]}
        />

        <div className="grid items-start gap-5 xl:grid-cols-2">
          <Report
            title={`Won and lost by ${unit}`}
            summary={
              decided === 0
                ? "No deals were won or lost in this period."
                : `${money(wonWorth)} won and ${money(worth(lost).valuePence)} lost.${
                    best.wonPence > 0 && closed.length > 1 ? ` The best ${unit} was ${best.name}, with ${money(best.wonPence)}.` : ""
                  }`
            }
            link={decided > 0 ? { href: table({ stage: "closed", close: closing }), label: `See the ${count(decided)}` } : undefined}
            table={{
              head: [unit === "week" ? "Week" : unit === "month" ? "Month" : "Year", "Won", "Value won", "Lost", "Value lost"],
              rows: closed.map((b) => [b.name, b.wonCount, exact(b.wonPence), b.lostCount, exact(b.lostPence)]),
              foot: ["In all", won.length, exact(wonWorth), lost.length, exact(worth(lost).valuePence)],
            }}
          >
            {decided > 0 ? (
              <ColumnChart
                label={`Value won and lost by ${unit}`}
                currency={currency}
                series={[
                  { label: "Won", tone: "main" },
                  { label: "Lost", tone: "second" },
                ]}
                columns={closed.map((b) => ({
                  label: b.label,
                  name: b.name,
                  values: [b.wonPence, b.lostPence],
                  notes: [
                    `${money(b.wonPence)} from ${count(b.wonCount)}`,
                    `${money(b.lostPence)} from ${count(b.lostCount)}`,
                  ],
                  href: table({ stage: "closed", close: rangeParam(b) }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="Forecast"
            summary={
              pipe.count === 0
                ? "There are no open deals."
                : `${count(pipe.count)} open today, worth ${money(pipe.valuePence)}, or ${money(pipe.weightedPence)} allowing for the chance of each.${
                    overdue.count > 0 ? ` ${count(overdue.count)} should have closed already.` : ""
                  }`
            }
            link={pipe.count > 0 ? { href: table({ stage: "open" }), label: `See the ${count(pipe.count)}` } : undefined}
            table={{
              head: ["Expected to close", "Deals", "Value", "Weighted"],
              rows: ahead.map((r) => [r.label, r.count, exact(r.valuePence), exact(r.weightedPence)]),
              foot: ["In all", pipe.count, exact(pipe.valuePence), exact(pipe.weightedPence)],
            }}
          >
            {pipe.count > 0 ? (
              <ColumnChart
                label="Open deals by the month they should close"
                currency={currency}
                stacked
                series={[
                  { label: "Weighted by chance", tone: "main" },
                  { label: "The rest of the value", tone: "light" },
                ]}
                columns={ahead.map((r) => ({
                  label: /^\d/.test(r.key) ? r.label.slice(0, 3) : r.label,
                  name: `${r.label}, ${count(r.count)}`,
                  values: [r.weightedPence, r.valuePence - r.weightedPence],
                  notes: [money(r.weightedPence), money(r.valuePence - r.weightedPence)],
                  href: table({ stage: "open", close: r.close }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="Pipeline by stage"
            summary={
              pipe.count === 0
                ? "There are no open deals."
                : `Most of the value is at ${DEAL_STAGE_LABELS[stages.reduce((a, b) => (b.valuePence > a.valuePence ? b : a)).stage]}.`
            }
            table={{
              head: ["Stage", "Deals", "Value", "Weighted"],
              rows: stages.map((s) => [DEAL_STAGE_LABELS[s.stage], s.count, exact(s.valuePence), exact(s.weightedPence)]),
              foot: ["In all", pipe.count, exact(pipe.valuePence), exact(pipe.weightedPence)],
            }}
          >
            {pipe.count > 0 ? (
              <BarList
                legend={{ part: "Weighted by chance", rest: "The rest of the value" }}
                bars={stages.map((s) => ({
                  key: s.stage,
                  label: DEAL_STAGE_LABELS[s.stage],
                  value: s.valuePence,
                  part: s.weightedPence,
                  text: `${money(s.valuePence)}, ${count(s.count)}`,
                  href: table({ stage: s.stage }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="Pipeline by owner"
            summary={
              pipe.count === 0
                ? "There are no open deals."
                : `${owners[0].name} ${owners[0].ownerId ? "has" : "owns"} the most, with ${money(owners[0].valuePence)}.`
            }
            table={{
              head: ["Owner", "Deals", "Value", "Weighted"],
              rows: owners.map((o) => [o.name, o.count, exact(o.valuePence), exact(o.weightedPence)]),
              foot: ["In all", pipe.count, exact(pipe.valuePence), exact(pipe.weightedPence)],
            }}
          >
            {pipe.count > 0 ? (
              <BarList
                legend={{ part: "Weighted by chance", rest: "The rest of the value" }}
                bars={owners.map((o) => ({
                  key: o.ownerId ?? "none",
                  label: o.name,
                  value: o.valuePence,
                  part: o.weightedPence,
                  text: `${money(o.valuePence)}, ${count(o.count)}`,
                  href: table({ stage: "open", owner: o.ownerId ?? "none" }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="How far deals get"
            summary={
              added.length === 0
                ? "No deals were added in this period."
                : `Of ${count(added.length)} added in this period, ${wonOfAdded} ${wonOfAdded === 1 ? "has" : "have"} been won so far. Each bar is the deals that got at least that far.`
            }
            link={
              added.length > 0 ? { href: table({ added: closing }), label: `See the ${count(added.length)}` } : undefined
            }
            table={{
              head: ["Stage", "Got this far", "Of those before", "Still here", "Lost here"],
              rows: steps.map((s, i) => [
                DEAL_STAGE_LABELS[s.stage],
                s.reached,
                i === 0 ? "—" : percent(steps[i - 1].reached ? s.reached / steps[i - 1].reached : null),
                s.stage === "won" ? "—" : s.open,
                s.stage === "won" ? "—" : s.lost,
              ]),
            }}
          >
            {added.length > 0 ? (
              <BarList
                bars={steps.map((s, i) => ({
                  key: s.stage,
                  label: DEAL_STAGE_LABELS[s.stage],
                  value: s.reached,
                  text:
                    i === 0 || steps[i - 1].reached === 0
                      ? count(s.reached)
                      : `${count(s.reached)}, ${percent(s.reached / steps[i - 1].reached)} of the stage before`,
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="Why deals are lost"
            summary={
              reasons.length === 0
                ? "No deals were lost in this period."
                : reasons[0].label === "Not recorded"
                  ? `${reasons[0].count} of ${lost.length} lost deals have no reason recorded.`
                  : `The most common reason is “${reasons[0].label}”, for ${reasons[0].count} of ${lost.length}.`
            }
            link={lost.length > 0 ? { href: table({ stage: "lost", close: closing }), label: `See the ${count(lost.length)}` } : undefined}
            table={{
              head: ["Reason", "Deals", "Value"],
              rows: reasons.map((r) => [r.label, r.count, exact(r.valuePence)]),
              foot: ["In all", lost.length, exact(worth(lost).valuePence)],
            }}
          >
            {reasons.length > 0 ? (
              <BarList
                bars={reasons.map((r) => ({
                  key: r.label,
                  label: r.label,
                  value: r.count,
                  text: `${count(r.count)}, ${money(r.valuePence)}`,
                  href: table({ stage: "lost", close: closing, reason: r.label }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="Where won deals come from"
            summary={
              won.length === 0
                ? "No deals were won in this period."
                : sources[0].source === "none"
                  ? `Most of what was won has no source recorded. It can be added on each deal.`
                  : `${sources[0].label} brought in the most, with ${money(sources[0].wonPence)}.`
            }
            link={won.length > 0 ? { href: table({ stage: "won", close: closing }), label: `See the ${count(won.length)}` } : undefined}
            table={{
              head: ["Source", "Won", "Lost", "Win rate", "Value won"],
              rows: sources.map((s) => [s.label, s.won, s.lost, percent(s.winRate), exact(s.wonPence)]),
              foot: ["In all", won.length, lost.length, percent(now.winRate), exact(wonWorth)],
            }}
          >
            {won.length > 0 ? (
              <BarList
                bars={sources.map((s) => ({
                  key: s.source,
                  label: s.label,
                  value: s.wonPence,
                  text: `${money(s.wonPence)}, won ${s.won} of ${s.won + s.lost}`,
                  href: table({ stage: "closed", close: closing, source: s.source }),
                }))}
              />
            ) : null}
          </Report>

          <Report
            title="What everyone has been doing"
            summary={
              allActivity === 0
                ? "Nothing was recorded in this period."
                : `${count(allActivity, "thing")} recorded in this period, ${people[0].total} of them by ${people[0].name}.`
            }
            link={{ href: "/activity", label: "See the activity" }}
            table={{
              head: ["Person", ...ACTIVITY_COLUMNS.map(([, label]) => label), "In all"],
              rows: people.map((p) => [p.name, ...ACTIVITY_COLUMNS.map(([type]) => p.counts[type] ?? 0), p.total]),
            }}
          >
            {allActivity > 0 ? (
              <BarList
                bars={people.map((p) => ({
                  key: p.id,
                  label: p.name,
                  value: p.total,
                  text:
                    ACTIVITY_COLUMNS.filter(([type]) => p.counts[type])
                      .slice(0, 3)
                      .map(([type, label]) => `${p.counts[type]} ${label.toLowerCase()}`)
                      .join(", ") || "Nothing recorded",
                }))}
              />
            ) : null}
          </Report>
        </div>

        <section aria-labelledby="recurring" className="space-y-2">
          <h2 id="recurring" className="text-[15px] font-semibold">
            Recurring revenue
          </h2>
          <StatStrip
            className={FILL_ROW}
            stats={[
              {
                label: "A month",
                value: formatMoney(Math.round(recurring.mrrPence / 100) * 100),
                hint: `${othersMonthly ? `and ${othersMonthly}. ` : ""}From ${count(recurring.activeCount, "contract or licence", "contracts and licences")}, as things stand today`,
                href: "/renewals",
              },
              {
                label: "A year",
                value: formatMoney(Math.round(recurring.arrPence / 100) * 100),
                hint: othersYearly ? `and ${othersYearly}` : "If nothing changes",
                href: "/renewals",
              },
              { label: "Ending soon", value: recurring.endingSoon, hint: "Inside the notice period", href: "/renewals" },
              { label: "Renewed this quarter", value: recurring.renewedThisQuarter, href: "/renewals" },
              { label: "Lapsed this quarter", value: recurring.lapsedThisQuarter, href: "/renewals" },
            ]}
          />
        </section>
      </Page>
    </>
  );
}
