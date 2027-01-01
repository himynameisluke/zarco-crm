// The figures along the top of the projects page. No database here: queries.ts
// fetches the rows.

import { businessDateString, daysUntil } from "@/lib/dates/business";

import type { TaskStatusValue } from "./labels";

export type MetricsProjectInput = {
  status: string;
  health: "on_track" | "at_risk" | "off_track";
  /** See progress.ts. Null when there is nothing to count yet. */
  progress: number | null;
  completedAt: Date | null;
};

/** What somebody left open on a project that is finished is nobody's work any more. */
type OnProject = { projectFinished?: boolean };
export type MetricsTaskInput = OnProject & { status: TaskStatusValue; dueAt: Date | null };
export type MetricsRiskInput = OnProject & { kind: "risk" | "blocker"; status: "open" | "monitoring" | "resolved" };

export type ProjectMetrics = {
  active: number;
  atRisk: number;
  blocked: number;
  overdueTasks: number;
  dueThisWeek: number;
  /** Across projects that are not finished. */
  avgProgress: number | null;
  completedThisMonth: number;
};

export function computeProjectMetrics(
  projects: MetricsProjectInput[],
  tasks: MetricsTaskInput[],
  risks: MetricsRiskInput[],
  now: Date,
): ProjectMetrics {
  const unfinished = projects.filter((p) => p.status !== "completed");

  let overdueTasks = 0;
  let dueThisWeek = 0;
  for (const task of tasks) {
    if (task.projectFinished || task.status === "done" || task.status === "cancelled" || !task.dueAt) continue;
    const days = daysUntil(task.dueAt, now);
    if (days < 0) overdueTasks++;
    else if (days <= 7) dueThisWeek++;
  }

  const progress = unfinished.map((p) => p.progress).filter((v) => v !== null);
  const month = businessDateString(now).slice(0, 7);

  return {
    active: projects.filter((p) => p.status === "in_progress").length,
    atRisk: unfinished.filter((p) => p.health !== "on_track").length,
    blocked: risks.filter((r) => !r.projectFinished && r.kind === "blocker" && r.status !== "resolved").length,
    overdueTasks,
    dueThisWeek,
    avgProgress: progress.length ? Math.round(progress.reduce((sum, v) => sum + v, 0) / progress.length) : null,
    completedThisMonth: projects.filter(
      (p) => p.completedAt && businessDateString(p.completedAt).slice(0, 7) === month,
    ).length,
  };
}
