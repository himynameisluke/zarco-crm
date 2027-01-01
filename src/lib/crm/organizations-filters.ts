import { isUuid } from "@/lib/ids";

import { COMPANY_KINDS, isTerm, LEAD_SOURCES } from "./vocabulary";
import { CONTACTED_OPTIONS, OPEN_DEAL_OPTIONS, readListState, type ListSpec, type ListState, type SearchParams } from "./views";

/** The companies list: what it can be filtered and sorted by. */
export const COMPANY_LIST: ListSpec = {
  path: "/organizations",
  filters: ["q", "kind", "owner", "tag", "source", "contacted", "deal", "parent"],
  sorts: {
    name: "asc",
    kind: "asc",
    industry: "asc",
    people: "desc",
    pipeline: "desc",
    owner: "asc",
    contacted: "desc",
    updated: "desc",
  },
  defaultSort: { by: "updated", dir: "desc" },
};

/** Reads the address and drops filters that make no sense, such as a kind that does not exist. */
export function readCompanyList(params: SearchParams): ListState {
  const state = readListState(COMPANY_LIST, params);
  const f = state.filters;
  if (!isTerm(COMPANY_KINDS, f.kind)) delete f.kind;
  if (f.source !== "none" && !isTerm(LEAD_SOURCES, f.source)) delete f.source;
  if (!["me", "none"].includes(f.owner) && !isUuid(f.owner)) delete f.owner;
  if (!isUuid(f.parent)) delete f.parent;
  if (!CONTACTED_OPTIONS.some((o) => o.value === f.contacted)) delete f.contacted;
  if (!OPEN_DEAL_OPTIONS.some((o) => o.value === f.deal)) delete f.deal;
  return state;
}
