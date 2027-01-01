import { describe, expect, it } from "vitest";

import type { TimelineItem } from "@/lib/timeline/queries";
import { plainTitle } from "@/lib/timeline/words";

import { clockTime, dayHeading, groupByDay, readActivityFilter } from "./filters";

const id = "0b0c2c0e-1111-4222-8333-444455556666";

describe("readActivityFilter", () => {
  it("reads every filter", () => {
    expect(readActivityFilter({ who: id, kind: "quote", source: "mcp", from: "2026-01-05", to: "2026-01-06" })).toEqual({
      filter: {
        authorId: id,
        types: ["quote_sent", "quote_viewed", "quote_accepted"],
        source: "mcp",
        from: new Date("2026-01-05T00:00:00Z"),
        until: new Date("2026-01-07T00:00:00Z"),
      },
      query: { who: id, kind: "quote", source: "mcp", from: "2026-01-05", to: "2026-01-06" },
    });
  });
  it("means UK days, on the days the clocks change too", () => {
    const { filter } = readActivityFilter({ from: "2026-03-29", to: "2026-03-29" });
    expect(filter.from).toEqual(new Date("2026-03-29T00:00:00Z"));
    expect(filter.until).toEqual(new Date("2026-03-29T23:00:00Z"));
    const autumn = readActivityFilter({ from: "2026-10-25", to: "2026-10-25" }).filter;
    expect(autumn.from).toEqual(new Date("2026-10-24T23:00:00Z"));
    expect(autumn.until).toEqual(new Date("2026-10-26T00:00:00Z"));
  });
  it("leaves out what makes no sense", () => {
    for (const bad of ["", "\u0000", "toString", "__proto__", "2026-02-30", "0002-01-01", "99999-01-01", "' or 1=1"]) {
      const { filter, query } = readActivityFilter({ who: bad, kind: bad, source: bad, from: bad, to: bad });
      expect(query).toEqual({});
      expect(Object.values(filter).filter(Boolean)).toEqual([]);
    }
    expect(readActivityFilter({ kind: ["call", "note"] }).query).toEqual({ kind: "call" });
  });
});

describe("days", () => {
  const at = (iso: string) => ({ id: iso, occurredAt: new Date(iso) }) as TimelineItem;
  it("groups by the day it was in the UK", () => {
    const items = ["2026-07-02T10:00:00Z", "2026-07-01T23:30:00Z", "2026-07-01T22:30:00Z"].map(at);
    expect(groupByDay(items).map((d) => [d.day, d.items.length])).toEqual([["2026-07-02", 2], ["2026-07-01", 1]]);
    expect(groupByDay([])).toEqual([]);
  });
  it("names them", () => {
    const now = new Date("2027-01-01T09:00:00Z");
    expect(dayHeading("2027-01-01", now)).toBe("Today");
    expect(dayHeading("2026-12-31", now)).toBe("Yesterday");
    expect(dayHeading("2026-12-30", now)).toBe("Wednesday 30 December 2026");
    expect(dayHeading("2027-02-01", now)).toBe("Monday 1 February");
    expect(clockTime(new Date("2026-07-01T23:05:00Z"))).toBe("00:05");
  });
});

describe("plainTitle", () => {
  it.each([
    ["in_progress → completed", "Moved from In progress to Completed"],
    ["negotiation → won", "Moved from Negotiation to Won"],
    ["Brookline → Won", "Brookline → Won"],
    ["Call with Jo", "Call with Jo"],
    [null, null],
  ])("%s", (title, plain) => expect(plainTitle(title)).toBe(plain));
});
