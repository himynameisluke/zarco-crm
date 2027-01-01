import { describe, expect, it } from "vitest";

import { timelineLayout } from "./timeline";

const TODAY = "2026-08-10";
const project = (id: string, startDate: string | null, endDate: string | null, due: string[] = []) => ({
  id,
  startDate,
  endDate,
  milestones: due.map((dueDate, i) => ({ id: `${id}-${i}`, dueDate })),
});

describe("timelineLayout", () => {
  it("starts on the first of a month, a little before the earliest date", () => {
    const layout = timelineLayout([project("a", "2026-08-10", "2026-09-20", ["2026-09-01"])], TODAY);
    expect(layout.months.map((m) => m.label)).toEqual(["Jul 2026", "Aug 2026", "Sept 2026", "Oct 2026"]);
    expect(layout.months[1].at).toBe(31);
    expect(layout.today).toBe(40);
    // The last day counts as part of the work.
    expect(layout.rows[0].bar).toEqual({ from: 40, to: 82 });
    expect(layout.rows[0].milestones).toEqual([{ id: "a-0", at: 62 }]);
  });

  it("shows today when there is nothing else", () => {
    const layout = timelineLayout([], TODAY);
    expect(layout.rows).toEqual([]);
    expect(layout.today).toBeGreaterThan(0);
    expect(layout.today).toBeLessThan(layout.length);
  });

  it("copes with one date, or none", () => {
    const { rows } = timelineLayout([project("a", null, "2026-08-20"), project("b", null, null)], TODAY);
    expect(rows[0].bar).toEqual({ from: 50, to: 51 });
    expect(rows[1].bar).toBeNull();
  });

  it("does not let one stray date stretch it over centuries", () => {
    const layout = timelineLayout(
      [project("old", "1926-01-01", "1926-02-01"), project("long", "1999-01-01", "2199-01-01", ["2199-01-01"])],
      TODAY,
    );
    expect(layout.months.length).toBeLessThan(5);
    expect(layout.rows[0].bar).toBeNull();
    expect(layout.rows[1]).toMatchObject({ bar: { from: 0, to: layout.length }, milestones: [] });
  });
});
