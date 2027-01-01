import { describe, expect, test } from "vitest";

import { groupTasks, taskGroup } from "./groups";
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
  test("every task lands in one group", () => {
    const tasks = [null, "2027-01-01T09:00:00Z", "2027-01-06T09:00:00Z", "2027-01-08T09:00:00Z", "2030-01-01T09:00:00Z"].map(
      (d) => ({ dueAt: d ? at(d) : null }),
    );
    expect(Object.values(groupTasks(tasks, wednesday)).map((g) => g.length)).toEqual([1, 1, 1, 1, 1]);
  });
});

describe("reminderText", () => {
  test("says what is due and what is late", () => {
    expect(reminderText({ today: 1, overdue: 0 })).toEqual({ title: "1 task due today", body: null });
    expect(reminderText({ today: 3, overdue: 1 })).toEqual({ title: "3 tasks due today", body: "1 more is overdue" });
    expect(reminderText({ today: 0, overdue: 2 })).toEqual({ title: "2 tasks overdue", body: "Nothing else is due today" });
  });
});
