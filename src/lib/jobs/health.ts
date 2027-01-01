/** How a background job is doing, in words for somebody who did not write it. */
export type JobHealth = { tone: "ok" | "warn" | "crit" | "neutral"; label: string; isProblem: boolean };

/** What people are told about a job that failed. Why is in the server log, for whoever runs the server. */
export const JOB_FAILED = "It stopped because of a problem. It will try again by itself, and the server log says what went wrong.";

export type JobRun = {
  lockedUntil: Date | null;
  lastStartedAt: Date | null;
  lastStatus: "ok" | "failed" | null;
};

export function jobHealth(everyMinutes: number, run: JobRun | undefined, now: Date = new Date()): JobHealth {
  if (run?.lockedUntil && run.lockedUntil > now) return { tone: "neutral", label: "Running", isProblem: false };
  if (!run?.lastStartedAt) return { tone: "neutral", label: "Not run yet", isProblem: false };
  if (run.lastStatus === "failed") return { tone: "crit", label: "Failed", isProblem: true };
  // Three missed turns. One can be missed when the run before it is slow.
  const late = now.getTime() - run.lastStartedAt.getTime() > (everyMinutes * 3 + 15) * 60_000;
  return late ? { tone: "warn", label: "Late", isProblem: true } : { tone: "ok", label: "Working", isProblem: false };
}

/** All the jobs in one line, and whether it is good news. */
export function jobsSummary(jobs: { health: JobHealth; hasRun: boolean }[]): { text: string; allWell: boolean } {
  const problems = jobs.filter((j) => j.health.isProblem).length;
  if (problems > 0) {
    return { text: `${problems} of ${jobs.length} ${problems === 1 ? "needs" : "need"} looking at.`, allWell: false };
  }
  const waiting = jobs.filter((j) => !j.hasRun).length;
  if (waiting === 0) return { text: "Everything is working.", allWell: true };
  // Some run once a day, so a new scheduler takes that long to get round to them all.
  const [who, when] =
    waiting === jobs.length
      ? ["Nothing has run yet.", "in an hour"]
      : [`${waiting} of ${jobs.length} ${waiting === 1 ? "has" : "have"} not run yet.`, "tomorrow"];
  return { text: `${who} If that is still so ${when}, the scheduler is not set up: see docs/SETUP.md.`, allWell: false };
}

/** "every 5 minutes", "every hour", "once a day". */
export function everyLabel(minutes: number): string {
  if (minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return days === 1 ? "once a day" : `every ${days} days`;
  }
  if (minutes % 60 === 0) return minutes === 60 ? "every hour" : `every ${minutes / 60} hours`;
  return minutes === 1 ? "every minute" : `every ${minutes} minutes`;
}
