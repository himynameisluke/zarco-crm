import { parsePage } from "@/components/kit/pagination";

// What the inbox list can be narrowed to, as it is written in its address. Pure.

export const SHOW = {
  unread: "Unread",
  ours: "Waiting for our reply",
  theirs: "Waiting for theirs",
  archived: "Archived",
} as const;

export type Show = keyof typeof SHOW;

export type InboxFilters = {
  who: "mine" | "everyone";
  show: Show | null;
  q: string;
  page: number;
};

/** Someone with a mailbox sees their own conversations first. Someone without one sees everyone's. */
export function readFilters(params: Record<string, string | undefined>, hasMailbox: boolean): InboxFilters {
  const who = params.who === "mine" || params.who === "everyone" ? params.who : hasMailbox ? "mine" : "everyone";
  const show = params.show && Object.hasOwn(SHOW, params.show) ? (params.show as Show) : null;
  return { who, show, q: (params.q ?? "").trim().slice(0, 100), page: parsePage(params.page) };
}

/** The same filters as a query string, "" or "?…", to carry from the list into a conversation and back. */
export function filterQuery(filters: InboxFilters, changes: Partial<InboxFilters> = {}): string {
  const f = { ...filters, ...changes };
  const query = new URLSearchParams();
  query.set("who", f.who);
  if (f.show) query.set("show", f.show);
  if (f.q) query.set("q", f.q);
  if (f.page > 1) query.set("page", String(f.page));
  return `?${query}`;
}
