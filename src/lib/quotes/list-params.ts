import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { addDays } from "@/lib/dates/calendar";
import { isUuid, oneParam } from "@/lib/ids";

import { QUOTE_STATUSES, type QuoteStatus } from "./status";

/** Filters for the list of quotes, as they come from its address. */
export type QuoteFilters = {
  q?: string;
  status?: QuoteStatus;
  /** Who wrote it. */
  ownerId?: string;
  /** Written at or after `from`, and before `to`. */
  from?: Date;
  to?: Date;
};

export const QUOTE_PERIODS = [
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "year", label: "This year" },
  { value: "last-year", label: "Last year" },
] as const;

/** Midnight in the UK at the start of a day. */
const startOf = (day: string) => parseBusinessDateTime(`${day}T00:00`) ?? undefined;

function period(value: string | undefined, now: Date): Pick<QuoteFilters, "from" | "to"> {
  const today = businessDateString(now);
  const year = Number(today.slice(0, 4));
  switch (value) {
    case "30d":
      return { from: startOf(addDays(today, -29)) };
    case "90d":
      return { from: startOf(addDays(today, -89)) };
    case "year":
      return { from: startOf(`${year}-01-01`) };
    case "last-year":
      return { from: startOf(`${year - 1}-01-01`), to: startOf(`${year}-01-01`) };
    default:
      return {};
  }
}

type Params = Record<string, string | string[] | undefined>;

/** Reads the filters, ignoring anything that is not one of the choices. */
export function readQuoteFilters(params: Params, now: Date = new Date()): QuoteFilters {
  const one = (name: string) => oneParam(params[name]);
  const status = QUOTE_STATUSES.find((s) => s === one("status"));
  const ownerId = one("owner");
  // Postgres refuses text with a NUL in it.
  const q = one("q")?.replaceAll("\0", "").trim().slice(0, 100);
  return {
    q: q || undefined,
    status,
    ownerId: isUuid(ownerId) ? ownerId : undefined,
    ...period(one("period"), now),
  };
}

export const isFiltered = (filters: QuoteFilters) => Object.values(filters).some(Boolean);

export const QUOTE_SORTS = ["number", "company", "total", "valid", "created"] as const;
export type QuoteSort = { by: (typeof QUOTE_SORTS)[number]; direction: "asc" | "desc" };

/** "total-desc". Anything else is newest first. */
export function readQuoteSort(value: string | string[] | undefined): QuoteSort {
  const [column, direction] = (oneParam(value) ?? "").split("-");
  const by = QUOTE_SORTS.find((s) => s === column);
  return by && (direction === "asc" || direction === "desc")
    ? { by, direction }
    : { by: "created", direction: "desc" };
}
