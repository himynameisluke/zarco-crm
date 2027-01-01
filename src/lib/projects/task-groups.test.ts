import { describe, expect, it } from "vitest";

import { groupTasks } from "./task-groups";

const PHASES = [
  { id: "p1", name: "Discovery" },
  { id: "p2", name: "Build" },
  { id: "p3", name: "Handover" },
];
const task = (id: string, projectPhaseId: string | null, due: string | null, status = "todo" as const) => ({
  id,
  projectPhaseId,
  dueAt: due ? new Date(due) : null,
  status: status as "todo" | "done" | "cancelled",
});

describe("groupTasks", () => {
  it("goes by phase, then by date, with undated ones at the end", () => {
    const groups = groupTasks(
      [
        task("a", "p2", null),
        task("b", "p1", "2027-01-08"),
        task("c", "p2", "2027-02-01"),
        task("d", null, "2027-01-01"),
        task("e", "p1", "2027-01-03"),
        task("f", "p2", null),
      ],
      PHASES,
    );
    expect(groups.map((g) => [g.name, g.open.map((t) => t.id).join("")])).toEqual([
      ["Discovery", "eb"],
      ["Build", "caf"],
      ["No phase", "d"],
    ]);
  });

  it("keeps finished tasks apart", () => {
    const [group] = groupTasks(
      [{ ...task("a", "p1", null), status: "done" }, { ...task("b", "p1", null), status: "cancelled" }, task("c", "p1", null)],
      PHASES,
    );
    expect(group.open.map((t) => t.id)).toEqual(["c"]);
    expect(group.finished.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("has nothing to show for a project with no tasks, and one plain list with no phases", () => {
    expect(groupTasks([], PHASES)).toEqual([]);
    expect(groupTasks([task("a", null, null)], []).map((g) => g.name)).toEqual(["Tasks"]);
  });
});
