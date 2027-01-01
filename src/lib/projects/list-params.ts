import { isUuid, oneParam } from "@/lib/ids";

import {
  PROJECT_HEALTHS,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  type ProjectHealthLabelValue,
  type ProjectStatusValue,
  type ProjectTypeValue,
} from "./labels";

/** Filters for the list of projects, as they come from its address. */
export type ProjectFilters = {
  q?: string;
  ownerId?: string;
  organizationId?: string;
  status?: ProjectStatusValue;
  health?: ProjectHealthLabelValue;
  projectType?: ProjectTypeValue;
};

export const PROJECT_VIEWS = ["table", "board", "timeline"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

export const PROJECT_SORTS = ["name", "progress", "target", "activity"] as const;
/** The timeline goes by start, and everything else by the latest change unless told otherwise. */
export type ProjectSort = { by: (typeof PROJECT_SORTS)[number] | "updated" | "start"; direction: "asc" | "desc" };

type Params = Record<string, string | string[] | undefined>;

/** Reads the filters, ignoring anything that is not one of the choices. */
export function readProjectFilters(params: Params): ProjectFilters {
  const one = (name: string) => oneParam(params[name]);
  const choice = <T extends string>(values: readonly T[], name: string) => values.find((v) => v === one(name));
  const id = (name: string) => {
    const value = one(name);
    return isUuid(value) ? value : undefined;
  };
  // Postgres refuses text with a NUL in it.
  const q = one("q")?.replaceAll("\0", "").trim().slice(0, 100);
  return {
    q: q || undefined,
    ownerId: id("ownerId"),
    organizationId: id("organizationId"),
    status: choice(PROJECT_STATUSES, "status"),
    health: choice(PROJECT_HEALTHS, "health"),
    projectType: choice(PROJECT_TYPES, "projectType"),
  };
}

export const isFiltered = (filters: ProjectFilters) => Object.values(filters).some(Boolean);

export const readProjectView = (value: string | string[] | undefined): ProjectView =>
  PROJECT_VIEWS.find((view) => view === oneParam(value)) ?? "table";

/** "name-asc". Anything else is the most recently changed first. */
export function readProjectSort(value: string | string[] | undefined): ProjectSort {
  const [column, direction] = (oneParam(value) ?? "").split("-");
  const by = PROJECT_SORTS.find((sort) => sort === column);
  return by && (direction === "asc" || direction === "desc")
    ? { by, direction }
    : { by: "updated", direction: "desc" };
}
