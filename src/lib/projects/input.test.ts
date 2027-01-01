import { describe, expect, it } from "vitest";

import { formErrors } from "@/lib/forms";

import {
  linkSchema,
  phasesProblem,
  projectPatchSchema,
  projectSchema,
  readPhases,
  readTemplateItems,
  taskSchema,
  workProblems,
  type WorkDraft,
} from "./input";

const project = { name: "Harbour", status: "not_started", health: "on_track" };
const problems = (input: Record<string, unknown>) => {
  const parsed = projectSchema.safeParse(input);
  return parsed.success ? {} : formErrors(parsed.error).fieldErrors;
};

describe("projectSchema", () => {
  it("refuses an end before the start", () => {
    expect(problems({ ...project, startDate: "2027-03-01", endDate: "2026-01-01" })).toEqual({
      endDate: "The target end is before the start",
    });
    expect(problems({ ...project, startDate: "2027-03-01", endDate: "2027-03-01" })).toEqual({});
    expect(problems({ ...project, startDate: "2027-03-01", endDate: "" })).toEqual({});
  });

  it("says what is wrong in words, field by field", () => {
    expect(problems({ name: " ", status: "done", health: "on_track", startDate: "20270-01-01" })).toEqual({
      name: "Give the project a name",
      status: "Choose one from the list",
      startDate: "Enter a real date",
    });
  });

  it("reads an empty choice as none", () => {
    expect(projectSchema.parse({ ...project, ownerId: "", projectType: "", dealId: "none" })).toMatchObject({
      ownerId: null,
      projectType: null,
      dealId: null,
    });
  });
});

describe("projectPatchSchema", () => {
  it("leaves alone what it was not given", () => {
    expect(projectPatchSchema.parse({ status: "on_hold" })).toEqual({ status: "on_hold" });
    expect(projectPatchSchema.parse({ ownerId: "" })).toEqual({ ownerId: null });
  });

  it("clears the progress when the box is left empty", () => {
    expect(projectPatchSchema.parse({ progressManual: "" })).toEqual({ progressManual: null });
    expect(projectPatchSchema.parse({ progressManual: "0" })).toEqual({ progressManual: 0 });
    for (const progressManual of ["101", "-1", "12.5", "lots"]) {
      expect(projectPatchSchema.safeParse({ progressManual }).success).toBe(false);
    }
  });

  it("refuses anything else", () => {
    expect(projectPatchSchema.safeParse({ workspaceId: "x" }).success).toBe(false);
  });
});

it("refuses a task due in the year 20270", () => {
  expect(taskSchema.safeParse({ title: "Call", priority: "normal", dueDay: "20270-06-01" }).success).toBe(false);
});

describe("linkSchema", () => {
  const url = (value: string) => linkSchema.safeParse({ title: "Plan", url: value });
  it("takes web addresses only", () => {
    expect(url("docs.example.com/plan").data?.url).toBe("https://docs.example.com/plan");
    expect(url("http://example.com").success).toBe(true);
    for (const value of ["", "javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "file:///etc/passwd"]) {
      expect(url(value).success, value).toBe(false);
    }
  });
});

describe("phasesProblem", () => {
  it("wants each name once, whatever its capitals", () => {
    expect(phasesProblem(["Build", "Test"])).toBeNull();
    expect(phasesProblem([])).toBeNull();
    expect(phasesProblem(["Build", "Test", " build "])).toContain("“build” is there twice");
    expect(phasesProblem(["Build", " "])).toContain("a name");
  });
});

describe("readPhases", () => {
  it("trims, and needs at least one", () => {
    expect(readPhases('[" Build ","Test"]')).toEqual({ phases: ["Build", "Test"] });
    expect(readPhases("[]").error).toBe("Keep at least one phase.");
    for (const broken of [null, "", "{", "{}", "[1]"]) expect(readPhases(broken).error).toBeTruthy();
  });
});

describe("template items", () => {
  const task: WorkDraft = { kind: "task", name: "Interview", description: "", phaseName: "Build", offsetDays: "3" };
  const read = (phases: string[], work: WorkDraft[]) => readTemplateItems(JSON.stringify({ phases, work }));

  it("refuses a phase that is not in the template", () => {
    expect(workProblems({ ...task, phaseName: "Biuld" }, ["Build"])).toEqual({
      phaseName: "Choose one of the phases above",
    });
    expect(read(["Build"], [{ ...task, phaseName: "Biuld" }]).error).toBe(
      "Interview: Choose one of the phases above.",
    );
  });

  it("reads days after the start", () => {
    const days = (offsetDays: string) => workProblems({ ...task, offsetDays }, ["Build"]).offsetDays;
    expect(days("")).toBeUndefined();
    expect(days("0")).toBeUndefined();
    expect(days("3650")).toBeUndefined();
    for (const bad of ["-1", "1.5", "3651", "soon"]) expect(days(bad), bad).toBeDefined();
  });

  it("puts phases first and keeps the order of the rest", () => {
    const result = read([" Build "], [task, { ...task, kind: "milestone", name: " Done ", offsetDays: "", phaseName: "" }]);
    expect(result).toEqual({
      items: [
        { kind: "phase", name: "Build", description: null, phaseName: null, offsetDays: null },
        { kind: "task", name: "Interview", description: null, phaseName: "Build", offsetDays: 3 },
        { kind: "milestone", name: "Done", description: null, phaseName: null, offsetDays: null },
      ],
    });
  });

  it("takes an empty template, and refuses rubbish", () => {
    expect(read([], [])).toEqual({ items: [] });
    expect(readTemplateItems("not json").error).toBeTruthy();
    expect(read([], Array.from({ length: 501 }, () => ({ ...task, phaseName: "" }))).error).toContain("500");
  });
});
