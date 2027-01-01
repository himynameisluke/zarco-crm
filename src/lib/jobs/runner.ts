import "server-only";
import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { jobRuns } from "@/lib/db/schema";

import { JOBS } from "./registry";
import type { Job } from "./types";

// One scheduled request drives everything: it runs each job that is due, until
// it is out of time. A lock per job in job_runs stops two requests running the
// same job at once, and lapses by itself if a run dies.

const LOCK_MINUTES = 6;

export type JobOutcome = {
  name: string;
  status: "ok" | "failed" | "skipped";
  result?: Record<string, unknown>;
  error?: string;
};

/** Takes the job's lock if it is free and, unless forced, the job is due. */
async function claim(job: Job, force: boolean): Promise<boolean> {
  await db.insert(jobRuns).values({ name: job.name }).onConflictDoNothing();
  // 30 seconds of slack, so a schedule that fires a little early still counts.
  const due = sql`(${jobRuns.lastStartedAt} is null or ${jobRuns.lastStartedAt}
    <= now() - make_interval(mins => ${job.everyMinutes}) + interval '30 seconds')`;
  const claimed = await db
    .update(jobRuns)
    .set({
      lockedUntil: sql`now() + make_interval(mins => ${LOCK_MINUTES})`,
      lastStartedAt: sql`now()`,
    })
    .where(
      sql`${jobRuns.name} = ${job.name}
        and (${jobRuns.lockedUntil} is null or ${jobRuns.lockedUntil} < now())
        ${force ? sql`` : sql`and ${due}`}`,
    )
    .returning({ name: jobRuns.name });
  return claimed.length > 0;
}

export async function runJob(
  job: Job,
  { force = false, deadline }: { force?: boolean; deadline: number },
): Promise<JobOutcome> {
  if (!(await claim(job, force))) return { name: job.name, status: "skipped" };
  let outcome: JobOutcome;
  try {
    const result = await job.run({ deadline, hasTime: () => Date.now() < deadline });
    outcome = { name: job.name, status: "ok", result: result ?? {} };
  } catch (error) {
    console.error(`job ${job.name} failed`, error);
    outcome = {
      name: job.name,
      status: "failed",
      error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error",
    };
  }
  await db
    .update(jobRuns)
    .set({
      lockedUntil: null,
      lastFinishedAt: new Date(),
      lastStatus: outcome.status === "ok" ? "ok" : "failed",
      lastError: outcome.error ?? null,
      lastResult: outcome.result ?? null,
    })
    .where(eq(jobRuns.name, job.name));
  return outcome;
}

/** Runs every job that is due. One that fails does not stop the rest. */
export async function runDueJobs(budgetMs = 240_000): Promise<JobOutcome[]> {
  const deadline = Date.now() + budgetMs;
  const outcomes: JobOutcome[] = [];
  for (const job of JOBS) {
    if (Date.now() >= deadline) break;
    outcomes.push(await runJob(job, { deadline }));
  }
  return outcomes;
}

/** Runs one job now, for a "Sync now" button. */
export async function runJobNow(name: string, budgetMs = 45_000): Promise<JobOutcome> {
  const job = JOBS.find((j) => j.name === name);
  if (!job) throw new Error(`No such job: ${name}`);
  return runJob(job, { force: true, deadline: Date.now() + budgetMs });
}
