import {
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  DEAL_TYPE_LABELS,
  DEAL_TYPES,
  type DealStage,
  type DealType,
} from "@/app/(app)/deals/schema";
import { LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { businessDateString } from "@/lib/dates/business";
import {
  addMonths,
  endOfMonth,
  endOfQuarter,
  formatDay,
  startOfMonth,
  startOfQuarter,
} from "@/lib/dates/calendar";
import { isUuid, oneParam } from "@/lib/ids";
import { bucketLostReason } from "@/lib/reports/lost-reason";

import { dealHealth, needsAttention } from "./health";
import type { DealRow } from "./queries";
import { isClosed } from "./transition";

// The filters on /deals, in its URL. The board, the table, the CSV and every
// figure on Home and Reports that links here use matchesDeal, so a figure and
// the list behind it cannot disagree.

export const ATTENTION = [
  { value: "any", label: "Needs attention" },
  { value: "overdue", label: "Past its close date" },
  { value: "cold", label: "Going cold" },
  { value: "no-step", label: "No next step" },
  { value: "step-due", label: "Next step due" },
] as const;
export type Attention = (typeof ATTENTION)[number]["value"];

export const CLOSE_PRESETS = [
  { value: "overdue", label: "Overdue" },
  { value: "this-month", label: "This month" },
  { value: "next-month", label: "Next month" },
  { value: "this-quarter", label: "This quarter" },
  { value: "none", label: "No date" },
] as const;

export type DealFilters = {
  q?: string;
  /** "me", "none", or somebody's id. */
  owner?: string;
  company?: string;
  type?: DealType;
  tag?: string;
  /** One stage, or "open" or "closed" for several. */
  stage?: DealStage | "open" | "closed";
  /** A preset, or dates: "2027-01-01..2027-01-31", with either end left out. */
  close?: string;
  attention?: Attention;
  source?: string;
  /** A group from the "reasons lost" report. */
  reason?: string;
  /** Dates the deal was added: same form as `close`. */
  added?: string;
  currency?: string;
};

export type DateRange = { from?: string; to?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2027-01-01..2027-01-31" as a range. Null for anything else. */
export function parseRange(value: string | undefined): DateRange | null {
  const [from, to, ...rest] = (value ?? "").split("..");
  if (to === undefined || rest.length || (!from && !to)) return null;
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) return null;
  return { from: from || undefined, to: to || undefined };
}

export const rangeParam = ({ from, to }: DateRange) => `${from ?? ""}..${to ?? ""}`;

const within = (date: string | null, { from, to }: DateRange) =>
  date !== null && (!from || date >= from) && (!to || date <= to);

function closeRange(close: string, today: string): DateRange | null {
  if (close === "this-month") return { from: startOfMonth(today), to: endOfMonth(today) };
  if (close === "next-month") {
    const next = addMonths(startOfMonth(today), 1);
    return { from: next, to: endOfMonth(next) };
  }
  if (close === "this-quarter") return { from: startOfQuarter(today), to: endOfQuarter(today) };
  return parseRange(close);
}

type Params = Record<string, string | string[] | undefined>;

/** Reads the filters from a query string. Anything that makes no sense is ignored. */
export function parseDealFilters(params: Params): DealFilters {
  const get = (key: string) => oneParam(params[key])?.trim().slice(0, 100) || undefined;
  const oneOf = <T extends string>(value: string | undefined, allowed: readonly T[]) =>
    allowed.find((a) => a === value);
  const owner = get("owner");
  const close = get("close");
  const company = get("company");
  const filters: DealFilters = {
    q: get("q"),
    owner: owner === "me" || owner === "none" || isUuid(owner) ? owner : undefined,
    company: company === "none" || isUuid(company) ? company : undefined,
    type: oneOf(get("type"), DEAL_TYPES),
    tag: get("tag")?.toLowerCase(),
    stage: oneOf(get("stage"), [...DEAL_STAGES, "open", "closed"] as const),
    close: CLOSE_PRESETS.some((p) => p.value === close) || parseRange(close) ? close : undefined,
    attention: oneOf(get("attention"), ATTENTION.map((a) => a.value)),
    source: get("source"),
    reason: get("reason"),
    added: parseRange(get("added")) ? get("added") : undefined,
    currency: get("currency")?.toUpperCase(),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
}

/** A link to /deals with these filters, for anything that shows a count of deals. */
export function dealsHref(filters: DealFilters, extra: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra })) if (value) params.set(key, value);
  const query = params.toString().replaceAll("%2C", ",");
  return query ? `/deals?${query}` : "/deals";
}

export type FilterContext = { userId: string; now: Date; staleDays: number };

/** The day a won or lost deal closed. */
export function closedOn(deal: Pick<DealRow, "closeDate" | "stageChangedAt">): string {
  return deal.closeDate ?? businessDateString(deal.stageChangedAt);
}

export function matchesDeal(deal: DealRow, filters: DealFilters, { userId, now, staleDays }: FilterContext): boolean {
  const { q, owner, company, type, tag, stage, close, attention, source, reason, added, currency } = filters;
  const closed = isClosed(deal.stage);

  if (stage === "open" ? closed : stage === "closed" ? !closed : stage && deal.stage !== stage) return false;
  if (owner && deal.ownerId !== (owner === "me" ? userId : owner === "none" ? null : owner)) return false;
  if (company && deal.organizationId !== (company === "none" ? null : company)) return false;
  if (type && deal.type !== type) return false;
  if (tag && !deal.tags.includes(tag)) return false;
  if (currency && deal.currency !== currency) return false;
  if (source && deal.leadSource !== (source === "none" ? null : source)) return false;
  if (reason && (deal.stage !== "lost" || bucketLostReason(deal.lostReason) !== reason)) return false;
  if (added && !within(businessDateString(deal.createdAt), parseRange(added) ?? {})) return false;

  if (q) {
    const text = [deal.name, deal.organizationName, deal.contactName, deal.nextStep, ...deal.tags]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    if (!q.toLowerCase().split(/\s+/).every((word) => text.includes(word))) return false;
  }
  if (close || attention) {
    const health = dealHealth(deal, now, staleDays);
    if (close === "overdue") {
      if (!health.overdue) return false;
    } else if (close === "none") {
      if (deal.closeDate !== null) return false;
    } else if (close) {
      const date = closed ? closedOn(deal) : deal.closeDate;
      if (!within(date, closeRange(close, businessDateString(now)) ?? {})) return false;
    }
    if (attention === "any" && !needsAttention(health)) return false;
    if (attention === "overdue" && !health.overdue) return false;
    if (attention === "cold" && !health.cold) return false;
    if (attention === "no-step" && !health.noNextStep) return false;
    if (attention === "step-due" && !health.stepDue) return false;
  }
  return true;
}

/** Each filter that is on, in words, for the line above a list. */
export function describeFilters(
  filters: DealFilters,
  names: { owner?: string; company?: string },
): { key: keyof DealFilters; label: string }[] {
  const { q, owner, company, type, tag, stage, close, attention, source, reason, added, currency } = filters;
  const range = (value: string) => {
    const { from, to } = parseRange(value) ?? {};
    if (from && to) return from === to ? `on ${formatDay(from)}` : `${formatDay(from)} to ${formatDay(to)}`;
    return from ? `from ${formatDay(from)}` : to ? `up to ${formatDay(to)}` : value;
  };
  const words: Partial<Record<keyof DealFilters, string>> = {
    q: q && `“${q}”`,
    owner: owner && (owner === "me" ? "Mine" : owner === "none" ? "No owner" : (names.owner ?? "Someone who has left")),
    attention: ATTENTION.find((a) => a.value === attention)?.label,
    stage: stage && (stage === "open" ? "Open" : stage === "closed" ? "Won and lost" : DEAL_STAGE_LABELS[stage]),
    close:
      close &&
      (close === "none"
        ? "No close date"
        : close === "overdue"
          ? "Overdue"
          : `Closing ${CLOSE_PRESETS.find((p) => p.value === close)?.label.toLowerCase() ?? range(close)}`),
    type: type && DEAL_TYPE_LABELS[type],
    tag: tag && `Tagged ${tag}`,
    company: company && (company === "none" ? "No company" : (names.company ?? "A deleted company")),
    source: source && (source === "none" ? "No source" : `From ${term(LEAD_SOURCES, source).label}`),
    reason: reason && `Lost: ${reason}`,
    added: added && `Added ${range(added)}`,
    currency: currency && `In ${currency}`,
  };
  return Object.entries(words).flatMap(([key, label]) =>
    label ? [{ key: key as keyof DealFilters, label }] : [],
  );
}

export const DEAL_SORTS = ["name", "company", "stage", "value", "owner", "close", "step", "stageDays", "activity"] as const;
export type DealSort = (typeof DEAL_SORTS)[number];

const SORT_VALUE: Record<DealSort, (d: DealRow) => string | number | null> = {
  name: (d) => d.name.toLowerCase(),
  company: (d) => d.organizationName?.toLowerCase() ?? null,
  stage: (d) => DEAL_STAGES.indexOf(d.stage),
  value: (d) => d.valuePence,
  owner: (d) => d.ownerName?.toLowerCase() ?? null,
  close: (d) => d.closeDate,
  step: (d) => (d.nextStep ? (d.nextStepDate ?? "9999") : null),
  stageDays: (d) => -d.stageChangedAt.getTime(),
  activity: (d) => d.lastTouchAt.getTime(),
};

/** Sorts a copy. Deals with nothing in the column go last, whichever way round it is. */
export function sortDeals(deals: DealRow[], sort: DealSort, descending: boolean): DealRow[] {
  const value = SORT_VALUE[sort];
  return [...deals].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null) || a.id.localeCompare(b.id);
    const order = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return (descending ? -order : order) || a.id.localeCompare(b.id);
  });
}

/** The table's order from its URL. Closing soonest first, unless told otherwise. */
export function parseSort(params: Params): { sort: DealSort; descending: boolean } {
  const sort = DEAL_SORTS.find((s) => s === oneParam(params.sort)) ?? "close";
  return { sort, descending: oneParam(params.dir) === "desc" };
}
