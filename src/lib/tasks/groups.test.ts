import { describe, expect, test } from "vitest";

import { groupStarts, taskGroup } from "./groups";
import { reminderText } from "./reminder-text";

const at = (iso: string) => new Date(iso);

describe("taskGroup", () => {
  const wednesday = at("2027-01-06T15:00:00Z");
  test("due earlier today is today, not overdue", () => {
    expect(taskGroup(at("2027-01-06T09:00:00Z"), wednesday)).toBe("today");
    expect(taskGroup(at("2027-01-05T23:59:00Z"), wednesday)).toBe("overdue");
  });
  test("the week ends on Sunday", () => {
    expect(taskGroup(at("2027-01-10T17:30:00Z"), wednesday)).toBe("week");
    expect(taskGroup(at("2027-01-11T09:00:00Z"), wednesday)).toBe("later");
    expect(taskGroup(at("2027-01-11T09:00:00Z"), at("2027-01-10T09:00:00Z"))).toBe("later");
  });
  test("goes by the UK day in summer", () => {
    // 00:15 on 2 July in London. A task due at 17:30 on the 1st is late.
    const justAfterMidnight = at("2027-07-01T23:15:00Z");
    expect(taskGroup(at("2027-07-01T16:30:00Z"), justAfterMidnight)).toBe("overdue");
    expect(taskGroup(at("2027-07-02T16:30:00Z"), justAfterMidnight)).toBe("today");
  });
  test("the day the clocks go back is one day long", () => {
    const sunday = at("2027-10-31T00:30:00Z");
    expect(taskGroup(at("2027-10-31T23:30:00Z"), sunday)).toBe("today");
  });
});

describe("groupStarts", () => {
  /** The heading, as the database works it out. */
  const byMoment = (due: Date, now: Date) => {
    const { today, tomorrow, nextWeek } = groupStarts(now);
    return due < today ? "overdue" : due < tomorrow ? "today" : due < nextWeek ? "week" : "later";
  };
  test.each([
    "2027-01-06T15:00:00Z", // a Wednesday
    "2027-01-10T23:59:00Z", // a Sunday, when there is nothing left of the week
    "2027-03-28T00:30:00Z", // the day the clocks go forward
    "2027-07-01T23:15:00Z", // just after midnight in London
    "2027-10-31T00:30:00Z", // the day they go back
  ])("agrees with taskGroup for every hour around %s", (iso) => {
    const now = at(iso);
    for (let hour = -72; hour <= 24 * 9; hour++) {
      const due = new Date(now.getTime() + hour * 3_600_000);
      expect([due.toISOString(), byMoment(due, now)]).toEqual([due.toISOString(), taskGroup(due, now)]);
    }
  });
});

describe("reminderText", () => {
  test("says what is due and what is late", () => {
    expect(reminderText({ today: 1, overdue: 0 })).toEqual({ title: "1 task due today", body: null });
    expect(reminderText({ today: 3, overdue: 1 })).toEqual({ title: "3 tasks due today", body: "1 more is overdue" });
    expect(reminderText({ today: 0, overdue: 2 })).toEqual({ title: "2 tasks overdue", body: "Nothing else is due today" });
  });
});
