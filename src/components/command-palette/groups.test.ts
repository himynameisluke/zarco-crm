import { describe, expect, it } from "vitest";

import type { Suggestions } from "@/lib/search/suggestions";

import { paletteGroups } from "./groups";

const hit = (id: string) => ({ kind: "deal" as const, id, title: `Deal ${id}`, detail: "Acme", href: `/deals/${id}` });
const found: Suggestions = {
  groups: [
    { kind: "deal", total: 1200, hits: [hit("1"), hit("2")] },
    { kind: "contact", total: 1, hits: [{ kind: "contact", id: "3", title: "Jo", detail: "", href: "/contacts/3" }] },
  ],
  recent: [hit("9")],
};
const shape = (typed: string, answer: Suggestions | null) => paletteGroups(typed, answer).map((g) => [g.heading, g.items.length]);

describe("paletteGroups", () => {
  it("starts with recent records, then what to make, then every page", () => {
    expect(paletteGroups("  ", found).map((g) => g.heading)).toEqual(["Recent", "Create", "Go to"]);
    expect(paletteGroups("", null).map((g) => g.heading)).toEqual(["Create", "Go to"]);
  });
  it("lists what was found, says when there is more, and ends with the full search", () => {
    expect(shape("acme", found)).toEqual([["Deals, 2 of 1,200", 2], ["Contacts", 1], ["Search", 1]]);
    expect(paletteGroups("a&b #1", null)[0].items[0]).toMatchObject({ label: "See all results for “a&b #1”", href: "/search?q=a%26b%20%231" });
  });
  it("puts a page or an action first when that is what was typed", () => {
    expect(paletteGroups("DEA", found)[0]).toMatchObject({ heading: "Go to", items: [{ label: "Deals" }] });
    expect(paletteGroups("new q", null)[0]).toMatchObject({ heading: "Create", items: [{ href: "/quotes/new" }] });
    expect(paletteGroups("n", null).map((g) => g.heading)).toEqual(["Search"]);
  });
  it("gives every item its own id", () => {
    for (const typed of ["", "de", "new"]) {
      const ids = paletteGroups(typed, found).flatMap((g) => g.items.map((i) => i.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
