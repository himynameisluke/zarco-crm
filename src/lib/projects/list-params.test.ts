import { describe, expect, it } from "vitest";

import { isFiltered, readProjectFilters, readProjectSort, readProjectView } from "./list-params";

const ID = "7b6a1c1e-3f5a-4a52-9a3b-1f2e3d4c5b6a";

describe("readProjectFilters", () => {
  it("reads what the page's own controls write", () => {
    expect(
      readProjectFilters({
        q: " harbour ",
        ownerId: ID,
        organizationId: ID,
        status: "on_hold",
        health: "at_risk",
        projectType: "integration",
      }),
    ).toEqual({
      q: "harbour",
      ownerId: ID,
      organizationId: ID,
      status: "on_hold",
      health: "at_risk",
      projectType: "integration",
    });
  });

  it("ignores anything that is not a choice", () => {
    const filters = readProjectFilters({
      q: "\0",
      ownerId: "abc",
      organizationId: ["x", ID],
      status: "done",
      health: "",
      projectType: "toString",
    });
    expect(isFiltered(filters)).toBe(false);
  });
});

describe("readProjectSort", () => {
  it("falls back to the latest changed", () => {
    expect(readProjectSort("target-asc")).toEqual({ by: "target", direction: "asc" });
    for (const value of [undefined, "", "name", "name-up", "updated-asc", "id-desc"]) {
      expect(readProjectSort(value)).toEqual({ by: "updated", direction: "desc" });
    }
  });
});

describe("readProjectView", () => {
  it("is the table unless told otherwise", () => {
    expect(readProjectView("board")).toBe("board");
    expect(readProjectView("gantt")).toBe("table");
    expect(readProjectView(undefined)).toBe("table");
  });
});
