import { describe, expect, test } from "vitest";

import { dueAtFromText, dueTime, moveDueTo, parseDueText } from "./due";

// A Friday morning.
const FRIDAY = new Date("2027-01-08T09:00:00Z");
const on = (text: string, now = FRIDAY) => parseDueText(text, now)?.value ?? null;

describe("parseDueText", () => {
  test.each([
    ["today", "2027-01-08"],
    ["Tomorrow", "2027-01-09"],
    ["day after tomorrow", "2027-01-10"],
    ["mon", "2027-01-11"],
    ["Thursday", "2027-01-14"],
    ["fri", "2027-01-15"],
    ["next fri", "2027-01-15"],
    ["next mon", "2027-01-11"],
    ["next week", "2027-01-11"],
    ["next month", "2027-02-01"],
    ["end of month", "2027-01-31"],
    ["in 3 days", "2027-01-11"],
    ["2 weeks", "2027-01-22"],
    ["in a month", "2027-02-08"],
    ["3 feb", "2027-02-03"],
    ["3rd of February", "2027-02-03"],
    ["Feb 3", "2027-02-03"],
    ["wed 3 feb", "2027-02-03"],
    ["3/2", "2027-02-03"],
    ["03/02/28", "2028-02-03"],
    ["3 feb 2028", "2028-02-03"],
    ["2027-02-03", "2027-02-03"],
    ["the 20th", "2027-01-20"],
    ["7 jan", "2028-01-07"],
    ["29 feb", "2028-02-29"],
  ])("%s", (text, date) => expect(on(text)).toBe(date));

  test.each([
    ["tomorrow 9am", "2027-01-09T09:00"],
    ["mon at 14:30", "2027-01-11T14:30"],
    ["3 feb 2.30pm", "2027-02-03T14:30"],
    ["noon", "2027-01-08T12:00"],
    ["tomorrow noon", "2027-01-09T12:00"],
    ["12am tomorrow", null],
    ["today 12am", "2027-01-08T00:00"],
    ["5pm", "2027-01-08T17:00"],
  ])("%s", (text, value) => expect(on(text)).toBe(value));

  test.each(["", "  ", "soon", "31 feb", "30/2/2027", "m", "2027-13-01", "tomorrow 25:00", "13pm", "<b>today</b>", "0/0", "may"])(
    "does not guess at %j",
    (text) => expect(on(text)).toBeNull(),
  );

  test("says what it understood", () => {
    expect(parseDueText("3 feb", FRIDAY)?.label).toBe("Wed 3 Feb 2027");
    expect(parseDueText("3 feb 9am", FRIDAY)?.label).toBe("Wed 3 Feb 2027, 09:00");
  });

  test("uses the UK day, not the UTC one", () => {
    // 00:30 on 2 July in London is still 1 July in UTC.
    expect(on("tomorrow", new Date("2027-07-01T23:30:00Z"))).toBe("2027-07-03");
    expect(on("end of month", new Date("2027-01-31T12:00:00Z"))).toBe("2027-01-31");
    expect(on("in 1 month", new Date("2027-01-31T12:00:00Z"))).toBe("2027-02-28");
  });
});

describe("due times", () => {
  test("a summer time is an hour ahead of UTC and a winter one is not", () => {
    expect(dueAtFromText("15 jul 9am", FRIDAY)?.toISOString()).toBe("2027-07-15T08:00:00.000Z");
    expect(dueAtFromText("15 jan 9am", FRIDAY)?.toISOString()).toBe("2027-01-15T09:00:00.000Z");
  });

  test("a date with no time is the end of the day, and is not shown as a time", () => {
    const due = dueAtFromText("15 jul", FRIDAY)!;
    expect(due.toISOString()).toBe("2027-07-15T16:30:00.000Z");
    expect(dueTime(due)).toBeNull();
  });

  test("moving a task keeps its time of day across the clocks changing", () => {
    const before = dueAtFromText("27 mar 9am", FRIDAY)!;
    const after = moveDueTo("2027-03-29", before)!;
    expect(dueTime(after)).toBe("09:00");
    expect(after.toISOString()).toBe("2027-03-29T08:00:00.000Z");
    expect(dueTime(moveDueTo("2027-03-29", null)!)).toBeNull();
  });
});
