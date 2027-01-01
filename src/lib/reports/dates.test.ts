import { expect, test } from "vitest";

import { monthsAgo, periodMonths } from "./dates";

const day = (date: Date) => date.toISOString().slice(0, 10);

test("monthsAgo stays inside the month it lands on", () => {
  expect(day(monthsAgo(new Date("2026-08-15T12:00:00Z"), 6))).toBe("2026-02-15");
  expect(day(monthsAgo(new Date("2027-05-31T12:00:00Z"), 3))).toBe("2027-02-28");
});

test("periodMonths maps the toggle to a month count", () => {
  expect(["3m", "6m", "12m"].map((p) => periodMonths(p as "3m"))).toEqual([3, 6, 12]);
});
