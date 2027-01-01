import { describe, expect, test } from "vitest";

import { bucketLostReason, lostReasonText, splitLostReason } from "./lost-reason";
import { parsePeriod, periodBuckets } from "./period";
import { axisTicks } from "./scale";

const dates = (params: Parameters<typeof parsePeriod>[0], today: string) => {
  const p = parsePeriod(params, today);
  return [p.from, p.to, p.previous.from, p.previous.to];
};

describe("parsePeriod", () => {
  test("on the last day of a long month", () => {
    const today = "2027-03-31";
    expect(dates({ period: "this-month" }, today)).toEqual(["2027-03-01", "2027-03-31", "2027-02-01", "2027-02-28"]);
    expect(dates({ period: "last-month" }, today)).toEqual(["2027-02-01", "2027-02-28", "2027-01-01", "2027-01-31"]);
    expect(dates({ period: "this-quarter" }, today)).toEqual(["2027-01-01", "2027-03-31", "2026-10-01", "2026-12-31"]);
  });
  test("on the first day of the year", () => {
    const today = "2027-01-01";
    expect(dates({ period: "last-month" }, today)).toEqual(["2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30"]);
    expect(dates({ period: "this-year" }, today)).toEqual(["2027-01-01", "2027-12-31", "2026-01-01", "2026-12-31"]);
    expect(dates({}, today)).toEqual(["2026-02-01", "2027-01-31", "2025-02-01", "2026-01-31"]);
  });
  test("custom dates, either way round, compared with the same length before", () => {
    expect(dates({ period: "custom", from: "2027-02-10", to: "2027-02-01" }, "2027-03-01")).toEqual([
      "2027-02-01", "2027-02-10", "2027-01-22", "2027-01-31",
    ]);
  });
  test("custom dates that are not dates fall back to the default", () => {
    expect(parsePeriod({ period: "custom", from: "2027-02-31", to: "2027-03-01" }, "2027-03-01").key).toBe("last-12-months");
    expect(parsePeriod({ period: "custom", from: "2027-02-01" }, "2027-03-01").key).toBe("last-12-months");
    expect(parsePeriod({ period: "custom", from: "0001-01-01", to: "9999-01-01" }, "2027-03-01").key).toBe("last-12-months");
  });
  test("names whole months by name", () => {
    expect(parsePeriod({ period: "last-month" }, "2027-01-01").label).toBe("Dec 2026");
    expect(parsePeriod({ period: "this-quarter" }, "2027-01-01").label).toBe("1 Jan to 31 Mar 2027");
  });
});

describe("periodBuckets", () => {
  test("weeks for a month, with the ends cut to fit", () => {
    const { unit, buckets } = periodBuckets({ from: "2027-01-01", to: "2027-01-31" });
    expect(unit).toBe("week");
    expect(buckets.map((b) => [b.from, b.to])).toEqual([
      ["2027-01-01", "2027-01-03"], ["2027-01-04", "2027-01-10"], ["2027-01-11", "2027-01-17"],
      ["2027-01-18", "2027-01-24"], ["2027-01-25", "2027-01-31"],
    ]);
  });
  test("months for a year and years for a decade, with no gaps", () => {
    const year = periodBuckets({ from: "2026-02-15", to: "2027-02-14" });
    expect(year.unit).toBe("month");
    expect(year.buckets).toHaveLength(13);
    expect(year.buckets.at(-1)).toMatchObject({ from: "2027-02-01", to: "2027-02-14", label: "Feb", name: "Feb 2027" });
    expect(periodBuckets({ from: "2018-01-01", to: "2027-12-31" }).buckets).toHaveLength(10);
  });
  test("a single day", () => {
    expect(periodBuckets({ from: "2027-01-01", to: "2027-01-01" }).buckets).toHaveLength(1);
  });
});

describe("lost reasons", () => {
  test("a choice with detail stays with its choice", () => {
    expect(bucketLostReason(lostReasonText("Timing", "budget frozen until April"))).toBe("Timing");
    expect(splitLostReason("Timing: budget frozen until April")).toEqual({ choice: "Timing", detail: "budget frozen until April" });
  });
  test("older free text is sorted into the choices", () => {
    expect(bucketLostReason("Went with a competitor on price")).toBe("Competitor");
    expect(bucketLostReason("too expensive for their budget")).toBe("Price");
    expect(bucketLostReason("decided to build it in-house")).toBe("Went in-house");
    expect(bucketLostReason("went quiet")).toBe("No decision");
    expect(bucketLostReason("random gibberish")).toBe("Other");
    expect(splitLostReason("random gibberish")).toEqual({ choice: "Other", detail: "random gibberish" });
  });
  test("nothing written is not a reason", () => {
    expect(bucketLostReason("  ")).toBe("Not recorded");
    expect(splitLostReason(null)).toEqual({ choice: "", detail: "" });
  });
});

describe("axisTicks", () => {
  test("starts at zero, ends at or past the biggest value, in round steps", () => {
    expect(axisTicks(0)).toEqual([0]);
    expect(axisTicks(100)).toEqual([0, 25, 50, 75, 100]);
    expect(axisTicks(4_350_000)).toEqual([0, 2_000_000, 4_000_000, 6_000_000]);
    expect(axisTicks(3, 4).at(-1)).toBe(3);
    expect(axisTicks(Number.NaN)).toEqual([0]);
  });
});
