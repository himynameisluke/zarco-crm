import { describe, expect, it } from "vitest";

import { expandTemplate, lastDay, workInOrder, type TemplateItemInput } from "./template";

const START = "2026-08-03";

const item = (overrides: Partial<TemplateItemInput>): TemplateItemInput => ({
  kind: "task",
  name: "item",
  description: null,
  phaseName: null,
  offsetDays: null,
  sortOrder: 0,
  ...overrides,
});

describe("expandTemplate", () => {
  it("gives nothing for a template with nothing in it", () => {
    expect(expandTemplate([], START)).toEqual({ phases: [], milestones: [], tasks: [] });
  });

  it("puts each kind in its own order", () => {
    const result = expandTemplate(
      [
        item({ kind: "phase", name: "Build", sortOrder: 2 }),
        item({ kind: "task", name: "First task" }),
        item({ kind: "phase", name: "Discovery", sortOrder: 0 }),
        item({ kind: "milestone", name: "Kick-off" }),
        item({ kind: "phase", name: "Design", sortOrder: 1 }),
        item({ kind: "task", name: "Second task" }),
      ],
      START,
    );
    expect(result.phases.map((p) => p.name)).toEqual(["Discovery", "Design", "Build"]);
    expect(result.tasks.map((t) => t.name)).toEqual(["First task", "Second task"]);
    expect(result.milestones.map((m) => m.name)).toEqual(["Kick-off"]);
  });

  it("counts days from the start", () => {
    const due = (offsetDays: number | null, start = START) =>
      expandTemplate([item({ offsetDays })], start).tasks[0].due;
    expect(due(5)).toBe("2026-08-08");
    expect(due(0)).toBe(START);
    expect(due(-2)).toBe("2026-08-01");
    expect(due(null)).toBeNull();
    // Across the night the clocks go back.
    expect(due(2, "2026-10-24")).toBe("2026-10-26");
  });

  it("keeps the phase each task names", () => {
    const [task] = expandTemplate([item({ phaseName: "Discovery", description: "Check fields" })], START).tasks;
    expect(task).toMatchObject({ phaseName: "Discovery", description: "Check fields" });
  });
});

describe("lastDay", () => {
  it("is the day the latest work is due", () => {
    expect(lastDay([{ offsetDays: 3 }, { offsetDays: 40 }, { offsetDays: null }], START)).toBe("2026-09-12");
    expect(lastDay([{ offsetDays: null }], START)).toBeNull();
    expect(lastDay([], START)).toBeNull();
  });
});

describe("workInOrder", () => {
  const phases = [item({ kind: "phase", name: "Plan" }), item({ kind: "phase", name: "Do", sortOrder: 1 })];
  const order = (...work: Partial<TemplateItemInput>[]) =>
    workInOrder([...phases, ...work.map(item)]).map((i) => i.name);

  it("goes by phase while the numbers start again in each", () => {
    expect(
      order(
        { name: "do 2", phaseName: "Do", sortOrder: 1 },
        { name: "do 1", phaseName: "Do", sortOrder: 0 },
        { name: "plan 2", phaseName: "Plan", sortOrder: 1 },
        { name: "plan 1", phaseName: "Plan", sortOrder: 0 },
      ),
    ).toEqual(["plan 1", "plan 2", "do 1", "do 2"]);
  });

  it("goes by the numbers alone once the editor has given them out", () => {
    expect(
      order({ name: "second", phaseName: "Plan", sortOrder: 3 }, { name: "first", phaseName: "Do", sortOrder: 2 }),
    ).toEqual(["first", "second"]);
    expect(order()).toEqual([]);
  });
});
