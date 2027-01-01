import { expect, it } from "vitest";

import { addDays } from "./dates";

it("adds days across months, leap years and the change to summer time", () => {
  expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2027-03-27", 2)).toBe("2027-03-29");
  expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
});
