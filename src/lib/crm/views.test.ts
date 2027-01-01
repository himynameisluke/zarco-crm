import { describe, expect, it } from "vitest";

import { CONTACT_LIST, readContactList } from "./contacts-filters";
import { readCompanyList } from "./organizations-filters";
import { cleanListQuery, listHref, listQuery, nextSort, phoneKey, phoneSearch, readListState, searchTerms } from "./views";

describe("reading a list's address", () => {
  it("uses the default order and no filters for a bare address", () => {
    expect(readContactList({})).toEqual({ filters: {}, sort: "updated", dir: "desc" });
  });

  it("survives repeated, empty, oversized and hostile parameters", () => {
    const state = readContactList({
      q: ["a\0b", "second"],
      stage: "nonsense",
      owner: "'; drop table contacts; --",
      tag: "  ",
      sort: "constructor",
      dir: "sideways",
    });
    expect(state).toEqual({ filters: { q: "ab" }, sort: "updated", dir: "desc" });
    expect(readContactList({ q: "x".repeat(5000) }).filters.q).toHaveLength(200);
  });

  it("keeps filters that make sense on each list", () => {
    expect(readContactList({ owner: "me", stage: "lead", kind: "customer" }).filters).toEqual({ owner: "me", stage: "lead" });
    expect(readCompanyList({ owner: "none", kind: "customer", stage: "lead" }).filters).toEqual({ owner: "none", kind: "customer" });
  });
});

describe("writing a list's address", () => {
  it("writes the same list the same way whatever order it arrived in", () => {
    const a = readContactList({ stage: "lead", q: "jo & co" });
    const b = readContactList({ q: "jo & co", stage: "lead", page: "3", utm: "x" });
    expect(listQuery(CONTACT_LIST, a)).toBe(listQuery(CONTACT_LIST, b));
    expect(cleanListQuery(CONTACT_LIST, "stage=lead&page=9&q=jo+%26+co")).toBe("q=jo+%26+co&stage=lead");
  });

  it("leaves the default order and page 1 out", () => {
    const state = readContactList({ sort: "updated", dir: "desc" });
    expect(listHref(CONTACT_LIST, state, { page: 1 })).toBe("/contacts");
    expect(listHref(CONTACT_LIST, state, { page: 2, view: "v" })).toBe("/contacts?view=v&page=2");
  });

  it("turns the order round on the second click", () => {
    const start = readContactList({});
    const byScore = nextSort(CONTACT_LIST, start, "score");
    expect(byScore).toMatchObject({ sort: "score", dir: "desc" });
    expect(nextSort(CONTACT_LIST, byScore, "score").dir).toBe("asc");
    expect(readListState(CONTACT_LIST, { sort: "name" }).dir).toBe("asc");
  });
});

describe("searching", () => {
  it("splits words, so the order typed does not matter", () => {
    expect(searchTerms("  Okonkwo   Daniel ")).toEqual(["Okonkwo", "Daniel"]);
    expect(searchTerms(undefined)).toEqual([]);
    expect(searchTerms("Zoë José 漢字 50%")).toEqual(["Zoe", "Jose", "漢字", "50%"]);
  });

  it("sees the same phone number however it is written", () => {
    const keys = ["01708 123456", "+44 1708 123456", "0044 (0)1708-123-456", "+44 (0) 1708 123456"].map(phoneKey);
    expect(new Set(keys)).toEqual(new Set(["1708123456"]));
    expect(phoneSearch("01708")).toBe("1708");
    expect(phoneSearch("Flat 3")).toBeNull();
    expect(phoneSearch("12")).toBeNull();
  });
});
