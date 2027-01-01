import { describe, expect, it } from "vitest";

import {
  businessDateString,
  businessDateTimeInput,
  businessHour,
  daysUntil,
  dueLabel,
  parseBusinessDateTime,
} from "./business";

describe("businessDateString", () => {
  it("rolls to the next day at UK midnight during BST (UTC+1)", () => {
    // 23:30 UTC on the 2nd is 00:30 BST on the 3rd — the business day is the 3rd.
    expect(businessDateString(new Date("2026-08-02T23:30:00Z"))).toBe(
      "2026-08-03",
    );
  });

  it("matches the UTC date during GMT (winter)", () => {
    expect(businessDateString(new Date("2026-01-15T23:30:00Z"))).toBe(
      "2026-01-15",
    );
  });

  it("matches the UTC date at midday year-round", () => {
    expect(businessDateString(new Date("2026-08-03T12:00:00Z"))).toBe(
      "2026-08-03",
    );
    expect(businessDateString(new Date("2026-01-15T12:00:00Z"))).toBe(
      "2026-01-15",
    );
  });

  it("respects an explicit timezone override", () => {
    expect(
      businessDateString(new Date("2026-08-03T02:00:00Z"), "America/New_York"),
    ).toBe("2026-08-02");
  });
});

describe("parseBusinessDateTime", () => {
  it("reads a typed time as UK time, winter and summer", () => {
    expect(parseBusinessDateTime("2027-01-15T09:00")?.toISOString()).toBe("2027-01-15T09:00:00.000Z");
    expect(parseBusinessDateTime("2027-07-15T09:00")?.toISOString()).toBe("2027-07-15T08:00:00.000Z");
  });

  it("is right on both sides of a clock change", () => {
    // Clocks go forward at 01:00 UTC on 28 March 2027.
    expect(parseBusinessDateTime("2027-03-28T00:30")?.toISOString()).toBe("2027-03-28T00:30:00.000Z");
    expect(parseBusinessDateTime("2027-03-28T03:00")?.toISOString()).toBe("2027-03-28T02:00:00.000Z");
  });

  it("puts a date with no time at the end of the working day", () => {
    expect(parseBusinessDateTime("2027-07-15")?.toISOString()).toBe("2027-07-15T16:30:00.000Z");
  });

  it("refuses what is not a date", () => {
    for (const bad of ["", "tomorrow", "2027-02-30", "2027-13-01", "2027-01-01T25:00", null, 5]) {
      expect(parseBusinessDateTime(bad)).toBeNull();
    }
  });

  it("round-trips through a datetime-local input", () => {
    const instant = parseBusinessDateTime("2027-07-15T09:00");
    expect(businessDateTimeInput(instant)).toBe("2027-07-15T09:00");
    expect(businessHour(instant as Date)).toBe(9);
  });
});

describe("dueLabel", () => {
  const now = new Date("2027-07-14T22:30:00Z"); // 23:30 in London
  it("counts UK calendar days", () => {
    expect(daysUntil("2027-07-15", now)).toBe(1);
    expect(daysUntil(new Date("2027-07-14T23:30:00Z"), now)).toBe(1);
    expect(dueLabel("2027-07-14", now)).toBe("today");
    expect(dueLabel("2027-07-15", now)).toBe("tomorrow");
    expect(dueLabel("2027-07-11", now)).toBe("3 days late");
    expect(dueLabel("2027-07-18", now)).toBe("in 4 days");
    expect(dueLabel("2027-08-18", now)).toBe("18 Aug");
    expect(dueLabel(null, now)).toBe("no date");
  });
});
