"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";

import { formatDateShort } from "@/lib/format";
import { isLate } from "@/lib/projects/dates";
import { PROJECT_STATUS_LABELS } from "@/lib/projects/labels";
import type { ProjectRow } from "@/lib/projects/queries";
import { timelineLayout } from "@/lib/projects/timeline";
import { cn } from "@/lib/utils";

const DAY_WIDTH = 5;

const BAR: Record<ProjectRow["status"], string> = {
  not_started: "bg-line-2",
  in_progress: "bg-link",
  on_hold: "bg-warn",
  completed: "bg-ok",
};

type TimelineProject = ProjectRow & {
  milestones: { id: string; name: string; dueDate: string; completedAt: Date | null }[];
};

/** "1 Aug 2026 to 12 Nov 2026", or whichever of the two there is. */
function dates({ startDate, endDate }: ProjectRow): string {
  if (startDate && endDate) return `${formatDateShort(startDate)} to ${formatDateShort(endDate)}`;
  if (startDate) return `From ${formatDateShort(startDate)}`;
  return endDate ? `Until ${formatDateShort(endDate)}` : "No dates yet";
}

/** Each project from start to target end, with its milestones. Opens at today. */
export function ProjectTimeline({ projects, today }: { projects: TimelineProject[]; today: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const layout = timelineLayout(projects, today);
  const todayAt = layout.today * DAY_WIDTH;

  useEffect(() => {
    const box = scroller.current;
    // A quarter of the way in: some of what was, and more of what is to come.
    if (box) box.scrollLeft = Math.max(0, todayAt - box.clientWidth / 4);
  }, [todayAt]);

  return (
    <>
      <div ref={scroller} className="card overflow-x-auto" tabIndex={0} role="region" aria-label="Timeline">
        <div className="relative grid w-max min-w-full grid-cols-[132px_1fr] sm:grid-cols-[260px_1fr]">
          <div className="sticky left-0 z-10 border-r border-b border-line bg-surface" />
          <div className="relative h-8 border-b border-line" style={{ minWidth: layout.length * DAY_WIDTH }}>
            {layout.months.map((month) => (
              <span
                key={month.at}
                className="t-num absolute top-0 h-8 border-l border-line-soft pl-1.5 text-[12px] leading-8 whitespace-nowrap text-ink-3"
                style={{ left: month.at * DAY_WIDTH }}
              >
                {month.label}
              </span>
            ))}
          </div>
          {projects.map((project, i) => {
            const row = layout.rows[i];
            return (
              <div key={project.id} className="contents">
                <div className="sticky left-0 z-10 min-w-0 border-r border-b border-line-soft border-r-line bg-surface px-3 py-2">
                  <Link href={`/projects/${project.id}`} className="link block truncate" title={project.name}>
                    {project.name}
                  </Link>
                  <p className="t-num text-[12px] text-ink-3 sm:truncate">{dates(project)}</p>
                </div>
                <div className="relative border-b border-line-soft">
                  {layout.months.map((month) => (
                    <span
                      key={month.at}
                      aria-hidden
                      className="absolute inset-y-0 border-l border-line-soft"
                      style={{ left: month.at * DAY_WIDTH }}
                    />
                  ))}
                  <span
                    aria-hidden
                    className="absolute inset-y-0 border-l-2 border-petal"
                    style={{ left: todayAt }}
                  />
                  {row.bar ? (
                    <span
                      className={cn("absolute top-1/2 h-2.5 min-w-1.5 -translate-y-1/2 rounded-full", BAR[project.status])}
                      title={`${project.name}: ${dates(project)}, ${PROJECT_STATUS_LABELS[project.status].toLowerCase()}`}
                      style={{
                        left: row.bar.from * DAY_WIDTH,
                        width: (row.bar.to - row.bar.from) * DAY_WIDTH,
                      }}
                    />
                  ) : null}
                  {row.milestones.map(({ id, at }) => {
                    const milestone = project.milestones.find((m) => m.id === id);
                    if (!milestone) return null;
                    const late = !milestone.completedAt && isLate(milestone.dueDate);
                    const state = milestone.completedAt ? "reached" : late ? "late" : "to come";
                    return (
                      <span
                        key={id}
                        role="img"
                        aria-label={`${milestone.name}, ${formatDateShort(milestone.dueDate)}, ${state}`}
                        title={`${milestone.name}, ${formatDateShort(milestone.dueDate)}, ${state}`}
                        className={cn(
                          "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border-2 border-surface",
                          milestone.completedAt ? "bg-ok" : late ? "bg-crit" : "bg-ink-3",
                        )}
                        style={{ left: (at + 0.5) * DAY_WIDTH }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 px-1 pt-3 text-[12.5px] text-ink-3">
        {(Object.keys(BAR) as ProjectRow["status"][]).map((status) => (
          <li key={status} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("h-2 w-4 rounded-full", BAR[status])} />
            {PROJECT_STATUS_LABELS[status]}
          </li>
        ))}
        {[
          ["bg-ink-3", "Milestone to come"],
          ["bg-ok", "Milestone reached"],
          ["bg-crit", "Milestone late"],
        ].map(([colour, label]) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rotate-45 rounded-[1px]", colour)} />
            {label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-3 border-l-2 border-petal" />
          Today
        </li>
      </ul>
    </>
  );
}
