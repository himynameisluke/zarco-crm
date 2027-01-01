import { and } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { describeFilters, filterConditions, parseFilters, parseFiltersJson, type ListFilters } from "./filters";

const now = new Date("2027-01-31T12:00:00Z");
const owner = "0b0e3a7e-5a1c-4a52-9d51-0f4f6f6f0a01";

function toSql(filters: ListFilters) {
  const where = and(...filterConditions(filters, now));
  return where ? new PgDialect().sqlToQuery(where) : { sql: "", params: [] };
}

describe("reading filters", () => {
  it("takes what a list stores", () => {
    expect(parseFilters({ tags: ["security"] })).toEqual({ tags: ["security"] });
    expect(parseFilters({})).toEqual({});
    expect(parseFilters(null)).toEqual({});
    expect(parseFilters({ lastContacted: { when: "before", days: 30 }, openDeal: false })).toEqual({
      lastContacted: { when: "before", days: 30 },
      openDeal: false,
    });
  });

  it("refuses the lot when any part makes no sense, rather than matching more people", () => {
    expect(parseFilters({ tags: ["security"], colour: "red" })).toBeNull();
    expect(parseFilters({ tags: [] })).toBeNull();
    expect(parseFilters({ tags: "security" })).toBeNull();
    expect(parseFilters({ owners: ["me"] })).toBeNull();
    expect(parseFilters({ openedWithin: 0 })).toBeNull();
    expect(parseFilters({ lastContacted: { when: "before" } })).toBeNull();
    expect(parseFilters([])).toBeNull();
    expect(parseFiltersJson("{oops")).toBeNull();
    expect(parseFiltersJson("")).toEqual({});
  });
});

describe("filters as SQL", () => {
  it("is empty for no filters", () => {
    expect(filterConditions({})).toEqual([]);
  });

  it("passes every value as a parameter", () => {
    const nasty = "'; drop table contacts; --";
    const query = toSql({ tags: [nasty], industries: [nasty], place: nasty, stages: [nasty] });
    expect(query.sql).not.toContain("drop table");
    expect(JSON.stringify(query.params)).toContain("drop table");
  });

  it("takes % and _ in a place literally", () => {
    expect(toSql({ place: "50%_off, Leeds" }).params).toEqual(["%50\\%\\_off%", "%Leeds%"]);
  });

  it("matches nobody for a place that is only commas", () => {
    expect(toSql({ place: ", ," }).sql).toContain("false");
  });

  it("counts people who were never contacted among those not contacted lately", () => {
    const query = toSql({ lastContacted: { when: "before", days: 30 } });
    expect(query.sql).toContain('"last_contacted_at" is null or');
    expect(query.params).toEqual(["2027-01-01T12:00:00.000Z"]);
    expect(toSql({ lastContacted: { when: "within", days: 30 } }).sql).not.toContain("is null");
    expect(toSql({ lastContacted: { when: "never" } }).sql).toBe('"contacts"."last_contacted_at" is null');
  });

  it("can ask for records nobody owns, alone or with somebody's", () => {
    expect(toSql({ owners: ["none"] }).sql).toBe('"contacts"."owner_id" is null');
    expect(toSql({ owners: ["none", owner] })).toMatchObject({ params: [owner] });
  });

  it("turns yes and no into opposite conditions", () => {
    expect(toSql({ openDeal: true }).sql).toMatch(/^exists/);
    expect(toSql({ openDeal: false }).sql).toMatch(/^not exists/);
    // Someone with no company is not a customer's contact.
    expect(toSql({ customer: false }).sql).toContain("is distinct from");
  });
});

describe("filters in words", () => {
  it("reads naturally", () => {
    expect(
      describeFilters(
        {
          stages: ["lead", "qualified"],
          tags: ["security"],
          companyKinds: ["prospect"],
          owners: [owner, "none"],
          lastContacted: { when: "before", days: 90 },
          openDeal: false,
          openedWithin: 1,
        },
        { [owner]: "Sam" },
      ),
    ).toEqual([
      "Stage is Lead or Qualified",
      "Tagged security",
      "Company is a prospect",
      "Owner is Sam or nobody",
      "Not contacted in the last 90 days",
      "Has no open deal",
      "Opened an email in the last day",
    ]);
    expect(describeFilters({})).toEqual([]);
  });
});
