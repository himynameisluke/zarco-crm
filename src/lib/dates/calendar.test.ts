import { describe, expect, test } from "vitest";

import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  formatWeekday,
  startOfQuarter,
  startOfWeek,
  weekday,
} from "./calendar";

describe("calendar dates", () => {
  test("adds days across a month, a year and the day the clocks change", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-27", 2)).toBe("2027-03-29"); // clocks go forward on the 28th
    expect(daysBetween("2027-03-27", "2027-03-29")).toBe(2);
    expect(daysBetween("2027-10-30", "2027-11-01")).toBe(2); // and back on the 31st
  });

  test("months stay inside the month they land on", () => {
    expect(addMonths("2027-05-31", -3)).toBe("2027-02-28");
    expect(addMonths("2028-05-31", -3)).toBe("2028-02-29");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });

  test("month and quarter ends", () => {
    expect(endOfMonth("2027-02-10")).toBe("2027-02-28");
    expect(endOfMonth("2026-12-31")).toBe("2026-12-31");
    expect(startOfQuarter("2027-12-31")).toBe("2027-10-01");
    expect(startOfQuarter("2027-01-01")).toBe("2027-01-01");
    expect(endOfQuarter("2027-02-28")).toBe("2027-03-31");
  });

  test("weeks run Monday to Sunday", () => {
    expect(weekday("2027-01-03")).toBe(7);
    expect(startOfWeek("2027-01-03")).toBe("2026-12-28");
    expect(endOfWeek("2027-01-03")).toBe("2027-01-03");
    expect(endOfWeek("2027-01-04")).toBe("2027-01-10");
  });

  test("shows the weekday", () => {
    expect(formatWeekday("2027-02-03")).toBe("Wed 3 Feb 2027");
  });
});
