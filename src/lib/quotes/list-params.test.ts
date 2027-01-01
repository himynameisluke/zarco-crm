import { describe, expect, it } from "vitest";

import { isFiltered, readQuoteFilters, readQuoteSort } from "./list-params";

const now = new Date("2027-07-15T10:00:00Z");

describe("readQuoteFilters", () => {
  it("ignores what is not one of the choices", () => {
    const filters = readQuoteFilters({ status: "bogus", owner: "abc", period: "ever", q: " \0 " }, now);
    expect(isFiltered(filters)).toBe(false);
  });

  it("takes the first of two values", () => {
    expect(readQuoteFilters({ status: ["sent", "draft"] }, now).status).toBe("sent");
  });

  it("starts days at midnight in the UK, summer and winter", () => {
    expect(readQuoteFilters({ period: "30d" }, now).from?.toISOString()).toBe("2027-06-15T23:00:00.000Z");
    const lastYear = readQuoteFilters({ period: "last-year" }, now);
    expect(lastYear.from?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(lastYear.to?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("readQuoteSort", () => {
  it("is newest first unless told otherwise", () => {
    expect(readQuoteSort("total-asc")).toEqual({ by: "total", direction: "asc" });
    for (const bad of [undefined, "", "total", "total-up", "constructor-asc", "id-desc"]) {
      expect(readQuoteSort(bad)).toEqual({ by: "created", direction: "desc" });
    }
  });
});
