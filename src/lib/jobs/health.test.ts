import { describe, expect, it } from "vitest";

import { everyLabel, jobHealth, jobsSummary } from "./health";

const now = new Date("2026-03-29T01:30:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const run = { lockedUntil: null, lastStartedAt: ago(5), lastStatus: "ok" as const };

describe("jobHealth", () => {
  it("says what state a job is in", () => {
    expect(jobHealth(5, undefined, now).label).toBe("Not run yet");
    expect(jobHealth(5, run, now).label).toBe("Working");
    expect(jobHealth(5, { ...run, lastStatus: "failed" }, now)).toMatchObject({ label: "Failed", isProblem: true });
    expect(jobHealth(5, { ...run, lockedUntil: ago(-3) }, now).label).toBe("Running");
  });

  it("notices a scheduler that has stopped, but not one slow run", () => {
    expect(jobHealth(5, { ...run, lastStartedAt: ago(20) }, now).isProblem).toBe(false);
    expect(jobHealth(5, { ...run, lastStartedAt: ago(31) }, now)).toMatchObject({ label: "Late", isProblem: true });
    expect(jobHealth(1440, { ...run, lastStartedAt: ago(1500) }, now).isProblem).toBe(false);
  });

  it("ignores the lock of a run that died", () => {
    expect(jobHealth(5, { ...run, lockedUntil: ago(1), lastStatus: null }, now).label).toBe("Working");
  });
});

describe("jobsSummary", () => {
  const of = (...runs: (typeof run | undefined)[]) =>
    jobsSummary(runs.map((r) => ({ health: jobHealth(5, r, now), hasRun: Boolean(r) })));

  it("only says all is well when everything has run and worked", () => {
    expect(of(run, run)).toEqual({ text: "Everything is working.", allWell: true });
    expect(of(run, undefined, undefined).text).toMatch(/^2 of 3 have not run yet\./);
    expect(of(run, undefined).allWell).toBe(false);
    expect(of(undefined, undefined).text).toMatch(/^Nothing has run yet\./);
  });

  it("puts a job that failed before one that has not run", () => {
    expect(of({ ...run, lastStatus: "ok", lastStartedAt: ago(60) }, undefined).text).toBe("1 of 2 needs looking at.");
  });
});

describe("everyLabel", () => {
  it("reads as people would say it", () => {
    expect([1, 5, 60, 180, 1440, 10080].map(everyLabel)).toEqual([
      "every minute",
      "every 5 minutes",
      "every hour",
      "every 3 hours",
      "once a day",
      "every 7 days",
    ]);
  });
});
