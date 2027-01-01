import { isUuid } from "@/lib/ids";

import { isTerm, LEAD_SOURCES, LIFECYCLE_STAGES } from "./vocabulary";
import { CONTACTED_OPTIONS, OPEN_DEAL_OPTIONS, readListState, type ListSpec, type ListState, type SearchParams } from "./views";

/** The contacts list: what it can be filtered and sorted by. */
export const CONTACT_LIST: ListSpec = {
  path: "/contacts",
  filters: ["q", "stage", "owner", "tag", "source", "contacted", "deal", "company"],
  sorts: {
    name: "asc",
    company: "asc",
    email: "asc",
    stage: "asc",
    deals: "desc",
    owner: "asc",
    score: "desc",
    contacted: "desc",
    updated: "desc",
  },
  defaultSort: { by: "updated", dir: "desc" },
};

/** Reads the address and drops filters that make no sense, such as a stage that does not exist. */
export function readContactList(params: SearchParams): ListState {
  const state = readListState(CONTACT_LIST, params);
  const f = state.filters;
  if (!isTerm(LIFECYCLE_STAGES, f.stage)) delete f.stage;
  if (f.source !== "none" && !isTerm(LEAD_SOURCES, f.source)) delete f.source;
  if (!["me", "none"].includes(f.owner) && !isUuid(f.owner)) delete f.owner;
  if (f.company !== "none" && !isUuid(f.company)) delete f.company;
  if (!CONTACTED_OPTIONS.some((o) => o.value === f.contacted)) delete f.contacted;
  if (!OPEN_DEAL_OPTIONS.some((o) => o.value === f.deal)) delete f.deal;
  return state;
}
