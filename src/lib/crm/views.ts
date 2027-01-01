import { oneParam } from "@/lib/ids";

// How a list page reads its address, and what a saved view remembers. Pure.
//
// A list is its URL: search, filters and order are query parameters, so a list
// can be bookmarked, shared, exported and saved. One ListSpec per list says
// which parameters it knows; anything else in the address is ignored.

export type SortDir = "asc" | "desc";
export type SearchParams = Record<string, string | string[] | undefined>;

export type ListSpec = {
  path: string;
  /** Filter parameters, in the order they are written to the address. */
  filters: readonly string[];
  /** Columns that can be sorted, and the direction a first click gives. */
  sorts: Record<string, SortDir>;
  defaultSort: { by: string; dir: SortDir };
};

export type ListState = {
  /** Only the filters that are set. */
  filters: Record<string, string>;
  sort: string;
  dir: SortDir;
};

/** Reads the address. Unknown columns and empty values are dropped. */
export function readListState(spec: ListSpec, params: SearchParams): ListState {
  const filters: Record<string, string> = {};
  for (const key of spec.filters) {
    // Postgres refuses a NUL character in text.
    const value = oneParam(params[key])?.replaceAll("\0", "").trim().slice(0, 200);
    if (value) filters[key] = value;
  }
  const by = oneParam(params.sort) ?? "";
  if (!Object.hasOwn(spec.sorts, by)) return { filters, sort: spec.defaultSort.by, dir: spec.defaultSort.dir };
  const dir = oneParam(params.dir);
  return { filters, sort: by, dir: dir === "asc" || dir === "desc" ? dir : spec.sorts[by] };
}

/** The list as a query string, always written the same way, without the page. */
export function listQuery(spec: ListSpec, state: ListState): string {
  const out = new URLSearchParams();
  for (const key of spec.filters) {
    if (state.filters[key]) out.set(key, state.filters[key]);
  }
  const isDefault = state.sort === spec.defaultSort.by && state.dir === spec.defaultSort.dir;
  if (!isDefault) {
    out.set("sort", state.sort);
    out.set("dir", state.dir);
  }
  return out.toString();
}

/** A link within the list. `extra` holds what is not part of the list itself: the page and the open view. */
export function listHref(
  spec: ListSpec,
  state: ListState,
  extra: { page?: number; view?: string | null } = {},
): string {
  const out = new URLSearchParams(listQuery(spec, state));
  if (extra.view) out.set("view", extra.view);
  if (extra.page && extra.page > 1) out.set("page", String(extra.page));
  const query = out.toString();
  return query ? `${spec.path}?${query}` : spec.path;
}

/** What clicking a column heading does: sort by it, or turn the order round. */
export function nextSort(spec: ListSpec, state: ListState, column: string): ListState {
  const dir = state.sort === column ? (state.dir === "asc" ? "desc" : "asc") : spec.sorts[column];
  return { ...state, sort: column, dir };
}

/** Headings for a table: which one the list is sorted by, and where clicking each goes. */
export function sortLinks(spec: ListSpec, state: ListState, view?: string) {
  return (column: string) => ({
    sortHref: listHref(spec, nextSort(spec, state, column), { view }),
    sorted: state.sort === column ? state.dir : undefined,
  });
}

/** The tabs over a list: everything, your own, and the saved views. */
export function listTabs(
  spec: ListSpec,
  state: ListState,
  views: ReadonlyArray<{ id: string; name: string; query: string }>,
  open: string | undefined,
  allLabel: string,
) {
  const mine = state.filters.owner === "me";
  const inView = (id: string, query: string) =>
    listHref(spec, readListState(spec, Object.fromEntries(new URLSearchParams(query))), { view: id });
  return [
    { id: "all", label: allLabel, href: spec.path, active: !open && !mine },
    { id: "mine", label: "Yours", href: `${spec.path}?owner=me`, active: !open && mine },
    ...views.map((v) => ({ id: v.id, label: v.name, href: inView(v.id, v.query), active: v.id === open })),
  ];
}

/** A stored or submitted query string, reduced to what the list understands. */
export function cleanListQuery(spec: ListSpec, query: string): string {
  return listQuery(spec, readListState(spec, Object.fromEntries(new URLSearchParams(query))));
}

export const hasFilters = (state: ListState) => Object.keys(state.filters).length > 0;

/** The words searched for, without their accents. Every one has to match somewhere, in any order. */
export function searchTerms(q: string | undefined): string[] {
  return (q ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean).slice(0, 8);
}

/**
 * The digits to look for when the search is a phone number, or null. "01708
 * 123456" and "+44 1708 123456" are the same number, so the prefix goes.
 */
export function phoneSearch(q: string | undefined): string | null {
  const text = (q ?? "").trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  const digits = phoneKey(text);
  return digits.length >= 3 ? digits : null;
}

/** A phone number with its formatting and its 0 or 44 prefix taken off. */
export function phoneKey(phone: string): string {
  return phone
    .replace(/\(0\)/g, "")
    .replace(/\D/g, "")
    .replace(/^(00)?44/, "")
    .replace(/^0+/, "");
}

/** The choices for the "last contacted" filter, on both lists. */
export const CONTACTED_OPTIONS = [
  { value: "7", label: "In the last 7 days" },
  { value: "30", label: "In the last 30 days" },
  { value: "not30", label: "Not for 30 days" },
  { value: "not90", label: "Not for 90 days" },
  { value: "never", label: "Never" },
] as const;

export const OPEN_DEAL_OPTIONS = [
  { value: "yes", label: "Has an open deal" },
  { value: "no", label: "No open deal" },
] as const;

/** Who is asking: their workspace's id and their own. A CurrentWorkspace is one. */
export type Viewer = { id: string; userId: string };

/** As many records as one bulk action takes. */
export const MAX_SELECTION = 10_000;

/** "1 deal", "2 deals", "1,200 companies". */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}

/** "a", "a and b", "a, b and c". */
export function listed(parts: readonly string[]): string {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
