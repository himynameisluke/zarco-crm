import { describe, expect, it } from "vitest";

import { afterWorkingDays, isWorkingTime, nextWorkingTime } from "./hours";

const iso = (d: Date) => d.toISOString();

describe("working hours", () => {
  it("is 9:00 to 17:00 on weekdays, UK time", () => {
    // Winter: UK time is UTC.
    expect(isWorkingTime(new Date("2027-01-05T08:59:00Z"))).toBe(false);
    expect(isWorkingTime(new Date("2027-01-05T09:00:00Z"))).toBe(true);
    expect(isWorkingTime(new Date("2027-01-05T16:59:00Z"))).toBe(true);
    expect(isWorkingTime(new Date("2027-01-05T17:00:00Z"))).toBe(false);
    // Summer: an hour ahead of UTC.
    expect(isWorkingTime(new Date("2027-07-06T08:00:00Z"))).toBe(true);
    expect(isWorkingTime(new Date("2027-07-06T16:00:00Z"))).toBe(false);
    // Saturday and Sunday.
    expect(isWorkingTime(new Date("2027-01-09T12:00:00Z"))).toBe(false);
    expect(isWorkingTime(new Date("2027-01-10T12:00:00Z"))).toBe(false);
  });

  it("waits for the next opening", () => {
    expect(iso(nextWorkingTime(new Date("2027-01-05T10:20:00Z")))).toBe("2027-01-05T10:20:00.000Z");
    expect(iso(nextWorkingTime(new Date("2027-01-05T03:00:00Z")))).toBe("2027-01-05T09:00:00.000Z");
    // Friday evening goes to Monday morning.
    expect(iso(nextWorkingTime(new Date("2027-01-08T18:00:00Z")))).toBe("2027-01-11T09:00:00.000Z");
    // 23:30 UTC on a summer Sunday is already Monday in the UK.
    expect(iso(nextWorkingTime(new Date("2027-07-04T23:30:00Z")))).toBe("2027-07-05T08:00:00.000Z");
  });

  it("counts working days and keeps the time of day", () => {
    // Thursday 10:20 plus 2 is Monday.
    expect(iso(afterWorkingDays(new Date("2027-01-07T10:20:00Z"), 2))).toBe("2027-01-11T10:20:00.000Z");
    expect(iso(afterWorkingDays(new Date("2027-01-07T10:20:00Z"), 0))).toBe("2027-01-07T10:20:00.000Z");
    // Added on a Saturday: the wait starts on Monday morning.
    expect(iso(afterWorkingDays(new Date("2027-01-09T12:00:00Z"), 1))).toBe("2027-01-12T09:00:00.000Z");
  });

  it("keeps the clock time when the clocks change", () => {
    // Spring forward on Sunday 28 March 2027: 10:00 UK is 10:00Z before and 09:00Z after.
    expect(iso(afterWorkingDays(new Date("2027-03-26T10:00:00Z"), 1))).toBe("2027-03-29T09:00:00.000Z");
    // Back on Sunday 31 October 2027.
    expect(iso(afterWorkingDays(new Date("2027-10-29T09:00:00Z"), 1))).toBe("2027-11-01T10:00:00.000Z");
    expect(iso(nextWorkingTime(new Date("2027-03-27T12:00:00Z")))).toBe("2027-03-29T08:00:00.000Z");
  });
});
