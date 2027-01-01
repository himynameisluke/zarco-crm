import { DEAL_STAGES, type DealStage } from "@/app/(app)/deals/schema";
import { LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { businessDateString } from "@/lib/dates/business";
import { addDays, addMonths, daysBetween, endOfMonth, formatMonth, startOfMonth } from "@/lib/dates/calendar";
import { closedOn } from "@/lib/deals/filters";
import type { DealRow } from "@/lib/deals/queries";
import { addUp, type Totals } from "@/lib/deals/totals";
import { isClosed } from "@/lib/deals/transition";
import { weightedPence } from "@/lib/deals/weights";

import { bucketLostReason } from "./lost-reason";
import type { Bucket, Dates } from "./period";

// Every sales figure in the app: Home, Reports, the deals board and the MCP
// server all call these. Each takes the deals it should count, so what is left
// out is always the caller's filter and never a surprise in here.

/** What a figure needs to know about a deal. */
export type MetricDeal = Pick<
  DealRow,
  | "id"
  | "stage"
  | "valuePence"
  | "currency"
  | "probability"
  | "closeDate"
  | "stageChangedAt"
  | "createdAt"
  | "ownerId"
  | "ownerName"
  | "lostReason"
  | "leadSource"
>;

/** A number of deals, what they are worth, and how many of them have no value filled in. */
export type Tally = { count: number; value: Totals; unpriced: number };

export function tally(deals: Pick<MetricDeal, "currency" | "valuePence">[]): Tally {
  return {
    count: deals.length,
    value: addUp(deals.map((d) => ({ currency: d.currency, pence: d.valuePence ?? 0 }))),
    unpriced: deals.filter((d) => d.valuePence === null).length,
  };
}

/** What deals are worth after allowing for how likely each one is. */
export function weightedTotal(
  deals: Pick<MetricDeal, "stage" | "currency" | "valuePence" | "probability">[],
): Totals {
  return addUp(deals.map((d) => ({ currency: d.currency, pence: weightedPence(d) })));
}

export type Pipeline = Tally & { weighted: Totals };

/** The deals still to be won or lost. */
export function pipeline(deals: MetricDeal[]): Pipeline {
  const open = deals.filter((d) => !isClosed(d.stage));
  return { ...tally(open), weighted: weightedTotal(open) };
}

/** Deals won or lost between two dates, by the day they closed and not by when anybody last edited them. */
export function closedBetween<T extends Pick<MetricDeal, "stage" | "closeDate" | "stageChangedAt">>(
  deals: T[],
  { from, to }: Dates,
  stage: "won" | "lost",
): T[] {
  return deals.filter((d) => d.stage === stage && closedOn(d) >= from && closedOn(d) <= to);
}

/** Won, out of those that were won or lost. Null until something has been decided. */
export function winRate(won: number, lost: number): number | null {
  return won + lost === 0 ? null : won / (won + lost);
}

const mean = (values: number[]) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

/** Average value of won deals in pence. Deals with no value are left out, not counted as nothing. */
export function averageValue(won: Pick<MetricDeal, "valuePence">[]): number | null {
  const average = mean(won.flatMap((d) => (d.valuePence === null ? [] : [d.valuePence])));
  return average === null ? null : Math.round(average);
}

/**
 * Average days from a deal being added to being won. A deal added after it was
 * won says nothing about how long winning takes, so it is left out.
 */
export function daysToClose(won: Pick<MetricDeal, "createdAt" | "closeDate" | "stageChangedAt">[]): number | null {
  const days = won.map((d) => daysBetween(businessDateString(d.createdAt), closedOn(d)));
  const average = mean(days.filter((d) => d >= 0));
  return average === null ? null : Math.round(average);
}

export type Results = {
  won: Tally;
  lost: Tally;
  winRate: number | null;
  averagePence: number | null;
  daysToClose: number | null;
};

export function results(deals: MetricDeal[], dates: Dates): Results {
  const won = closedBetween(deals, dates, "won");
  const lost = closedBetween(deals, dates, "lost");
  return {
    won: tally(won),
    lost: tally(lost),
    winRate: winRate(won.length, lost.length),
    averagePence: averageValue(won),
    daysToClose: daysToClose(won),
  };
}

const total = (deals: { valuePence: number | null }[]) => deals.reduce((sum, d) => sum + (d.valuePence ?? 0), 0);

// From here on, figures for charts. They take deals in one currency and give
// plain pence, because a bar cannot be drawn to two scales.

export type ClosedBucket = Bucket & { wonCount: number; wonPence: number; lostCount: number; lostPence: number };

export function closedByBucket(deals: MetricDeal[], buckets: Bucket[]): ClosedBucket[] {
  return buckets.map((bucket) => {
    const won = closedBetween(deals, bucket, "won");
    const lost = closedBetween(deals, bucket, "lost");
    return { ...bucket, wonCount: won.length, wonPence: total(won), lostCount: lost.length, lostPence: total(lost) };
  });
}

export type Worth = { count: number; valuePence: number; weightedPence: number };

export function worth(deals: Pick<MetricDeal, "stage" | "valuePence" | "probability">[]): Worth {
  return {
    count: deals.length,
    valuePence: total(deals),
    weightedPence: deals.reduce((sum, d) => sum + weightedPence(d), 0),
  };
}

/** `close` is the filter on /deals that shows the same deals. */
export type ForecastRow = Worth & { key: string; label: string; close: string };

/**
 * Open deals by the month they should close: what is overdue, this month and
 * the next five, later, and no date. Every open deal is in exactly one row, so
 * the rows add up to the pipeline.
 */
export function forecast(deals: MetricDeal[], today: string): ForecastRow[] {
  const open = deals.filter((d) => !isClosed(d.stage));
  const month = startOfMonth(today);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i));
  const end = endOfMonth(months[5]);
  const row = (key: string, label: string, close: string, test: (date: string) => boolean): ForecastRow => ({
    key,
    label,
    close,
    ...worth(open.filter((d) => d.closeDate !== null && test(d.closeDate))),
  });
  return [
    row("overdue", "Overdue", "overdue", (date) => date < today),
    ...months.map((start) => {
      // Earlier this month is overdue, so this month starts today.
      const from = start < today ? today : start;
      const to = endOfMonth(start);
      return row(start.slice(0, 7), formatMonth(start), `${from}..${to}`, (date) => date >= from && date <= to);
    }),
    row("later", "Later", `${addDays(end, 1)}..`, (date) => date > end),
    { key: "none", label: "No date", close: "none", ...worth(open.filter((d) => d.closeDate === null)) },
  ];
}

export const OPEN_STAGES = DEAL_STAGES.filter((s) => !isClosed(s));

export function byStage(deals: MetricDeal[]): (Worth & { stage: DealStage })[] {
  return OPEN_STAGES.map((stage) => ({ stage, ...worth(deals.filter((d) => d.stage === stage)) }));
}

/** Open deals per owner, biggest first. */
export function byOwner(deals: MetricDeal[]): (Worth & { ownerId: string | null; name: string })[] {
  const owners = new Map<string | null, MetricDeal[]>();
  for (const deal of deals) {
    if (!isClosed(deal.stage)) owners.set(deal.ownerId, [...(owners.get(deal.ownerId) ?? []), deal]);
  }
  return [...owners]
    .map(([ownerId, owned]) => ({ ownerId, name: owned[0].ownerName ?? "Nobody", ...worth(owned) }))
    .sort((a, b) => b.valuePence - a.valuePence || b.count - a.count || a.name.localeCompare(b.name));
}

export type StageMoveRecord = { dealId: string; fromStage: unknown; toStage: unknown };
export type FunnelStep = {
  stage: DealStage;
  /** Deals that got at least this far. */
  reached: number;
  /** Of those: still at this stage, lost from it, or gone further. They add up to `reached`. */
  open: number;
  lost: number;
  movedOn: number;
};

const FUNNEL: DealStage[] = [...OPEN_STAGES, "won"];

/**
 * How far a set of deals got, from the moves recorded on their timelines. A
 * deal counts for every stage up to the furthest one it reached, skipped
 * stages included, so each step is never bigger than the one before.
 */
export function funnel(deals: Pick<MetricDeal, "id" | "stage">[], moves: StageMoveRecord[]): FunnelStep[] {
  const depth = (stage: unknown) => FUNNEL.indexOf(stage as DealStage);
  const furthest = new Map(deals.map((d) => [d.id, Math.max(depth(d.stage), 0)]));
  for (const { dealId, fromStage, toStage } of moves) {
    const sofar = furthest.get(dealId);
    if (sofar === undefined) continue;
    // A win that was undone is not progress: only count being won for deals that are.
    const seen = [fromStage, toStage].filter((s) => s !== "won").map(depth);
    furthest.set(dealId, Math.max(sofar, ...seen));
  }
  return FUNNEL.map((stage, i) => {
    const movedOn = deals.filter((d) => (furthest.get(d.id) ?? 0) > i).length;
    const stopped = deals.filter((d) => furthest.get(d.id) === i);
    const lost = stopped.filter((d) => d.stage === "lost").length;
    return { stage, reached: movedOn + stopped.length, open: stopped.length - lost, lost, movedOn };
  });
}

export function reasonsLost(lost: Pick<MetricDeal, "lostReason" | "valuePence">[]): { label: string; count: number; valuePence: number }[] {
  const groups = new Map<string, { label: string; count: number; valuePence: number }>();
  for (const deal of lost) {
    const label = bucketLostReason(deal.lostReason);
    const group = groups.get(label) ?? { label, count: 0, valuePence: 0 };
    group.count += 1;
    group.valuePence += deal.valuePence ?? 0;
    groups.set(label, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.valuePence - a.valuePence || a.label.localeCompare(b.label));
}

export type SourceRow = { source: string; label: string; won: number; lost: number; winRate: number | null; wonPence: number };

/** Where the deals decided in a period came from, by what they brought in. */
export function bySource(won: MetricDeal[], lost: MetricDeal[]): SourceRow[] {
  const sources = new Set([...won, ...lost].map((d) => d.leadSource));
  return [...sources]
    .map((source) => {
      const w = won.filter((d) => d.leadSource === source);
      const l = lost.filter((d) => d.leadSource === source);
      return {
        source: source ?? "none",
        label: source ? term(LEAD_SOURCES, source).label : "Not recorded",
        won: w.length,
        lost: l.length,
        winRate: winRate(w.length, l.length),
        wonPence: total(w),
      };
    })
    .sort((a, b) => b.wonPence - a.wonPence || b.won - a.won || a.label.localeCompare(b.label));
}
