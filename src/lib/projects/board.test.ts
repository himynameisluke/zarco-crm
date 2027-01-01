import { describe, expect, it } from "vitest";

import { boardColumns, canMoveTo, columnForProject, COMPLETE_COLUMN, planMove, UNPHASED_COLUMN } from "./board";

const DEFAULTS = ["Discovery", "Build", "Hypercare"];

describe("boardColumns", () => {
  const names = (...projects: string[][]) =>
    boardColumns(DEFAULTS, projects)
      .map((c) => c.label)
      .slice(1, -1);

  it("is the usual phases when there are no projects, or one goes by them", () => {
    expect(names()).toEqual(DEFAULTS);
    expect(names([])).toEqual(DEFAULTS);
  });

  it("leaves out phases that no project has", () => {
    expect(names(["Discovery", "Build"])).toEqual(["Discovery", "Build"]);
  });

  it("puts a project's own phases where they come in that project", () => {
    expect(names([], ["Kick-off", "Build", "Training", "Hypercare", "Review"])).toEqual([
      "Kick-off",
      "Discovery",
      "Build",
      "Training",
      "Hypercare",
      "Review",
    ]);
  });

  it("has one column for a name that is listed twice", () => {
    expect(boardColumns(["Build", "Build"], [["Build"], ["Build", "Build"]])).toHaveLength(3);
  });

  it("has one column for a name in two spellings, and calls it what the workspace does", () => {
    expect(names(["DISCOVERY", "build "], ["Build", "Sign-off"], ["sign-off"])).toEqual(["Discovery", "Build", "Sign-off"]);
  });
});

describe("columnForProject", () => {
  it("goes by the phase, unless the project is finished", () => {
    expect(columnForProject({ currentPhaseName: "Build", status: "in_progress" })).toBe("build");
    expect(columnForProject({ currentPhaseName: "Build", status: "completed" })).toBe(COMPLETE_COLUMN);
    expect(columnForProject({ currentPhaseName: null, status: "on_hold" })).toBe(UNPHASED_COLUMN);
  });
});

describe("planMove", () => {
  const project = { status: "in_progress", phases: ["Build", "Handover"] };

  it("refuses a phase the project does not have", () => {
    expect(planMove(project, "Hypercare", DEFAULTS)).toBeNull();
    expect(canMoveTo("Handover", project.phases, DEFAULTS)).toBe(true);
  });

  it("gives a project without phases the workspace's", () => {
    expect(planMove({ status: "in_progress", phases: [] }, "Build", DEFAULTS)).toEqual({
      phase: "Build",
      adoptDefaults: true,
      status: null,
    });
    expect(planMove({ status: "in_progress", phases: [] }, "Handover", DEFAULTS)).toBeNull();
  });

  it("finds the phase whatever its spelling, and keeps the project's own", () => {
    expect(planMove({ status: "in_progress", phases: ["solution design"] }, "Solution Design", DEFAULTS)?.phase).toBe(
      "solution design",
    );
  });

  it("starts a project that had not been started", () => {
    expect(planMove({ ...project, status: "not_started" }, "Build", DEFAULTS)?.status).toBe("in_progress");
  });

  it("leaves one that is on hold on hold", () => {
    expect(planMove({ ...project, status: "on_hold" }, "Build", DEFAULTS)?.status).toBeNull();
  });

  it("keeps the phase of a finished project, so that reopening can go back to it", () => {
    expect(planMove(project, COMPLETE_COLUMN, DEFAULTS)?.phase).toBeUndefined();
    expect(planMove(project, UNPHASED_COLUMN, DEFAULTS)?.phase).toBeNull();
  });

  it("finishes and reopens", () => {
    expect(planMove(project, COMPLETE_COLUMN, DEFAULTS)?.status).toBe("completed");
    expect(planMove({ ...project, status: "completed" }, COMPLETE_COLUMN, DEFAULTS)?.status).toBeNull();
    expect(planMove({ ...project, status: "completed" }, "Build", DEFAULTS)?.status).toBe("in_progress");
    expect(planMove({ ...project, status: "completed" }, UNPHASED_COLUMN, DEFAULTS)?.status).toBe("in_progress");
  });
});
