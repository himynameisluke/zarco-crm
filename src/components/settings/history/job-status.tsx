import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { db } from "@/lib/db";
import { jobRuns } from "@/lib/db/schema";
import { formatAgo } from "@/lib/format";
import { everyLabel, JOB_FAILED, jobHealth, jobsSummary } from "@/lib/jobs/health";
import { JOBS } from "@/lib/jobs/registry";

import { RunNowButton } from "./run-now-button";

/**
 * What the CRM does by itself, when it last did it, and whether it worked.
 * Folded away while all is well. It is the same work for every workspace, so
 * only show it to those who look after a real one.
 */
export async function JobStatus() {
  const runs = new Map((await db.select().from(jobRuns)).map((r) => [r.name, r]));
  const jobs = JOBS.map((job) => {
    const run = runs.get(job.name);
    return { ...job, run, health: jobHealth(job.everyMinutes, run) };
  });
  const problems = jobs.filter((j) => j.health.isProblem).length;
  const summary = jobsSummary(jobs.map(({ health, run }) => ({ health, hasRun: Boolean(run?.lastStartedAt) })));

  return (
    <Section title="Background work" description="What the CRM does by itself." flush>
      <details open={!summary.allWell}>
        <summary className="cursor-pointer border-t border-line-soft px-4 py-2.5">
          <span className={problems > 0 ? "font-medium text-crit-text" : undefined}>{summary.text}</span>
        </summary>
        <ul>
          {jobs.map(({ name, description, everyMinutes, run, health }) => (
            <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft px-4 py-2.5">
              <div className="min-w-0 flex-1 basis-64">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {description}
                  <Pill tone={health.tone}>{health.label}</Pill>
                </p>
                <p className="text-[13px] text-ink-3">
                  Runs {everyLabel(everyMinutes)}. Last run: {formatAgo(run?.lastStartedAt)}
                </p>
                {run?.lastStatus === "failed" ? <p className="text-[13px] text-crit-text">{JOB_FAILED}</p> : null}
              </div>
              <RunNowButton name={name} description={description} />
            </li>
          ))}
        </ul>
      </details>
    </Section>
  );
}
