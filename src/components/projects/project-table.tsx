import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";

import { PersonAvatar } from "@/components/kit/avatar";
import { TableWrap } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { formatRelative } from "@/lib/format";
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS } from "@/lib/projects/labels";
import type { ProjectSort } from "@/lib/projects/list-params";
import type { ProjectRow } from "@/lib/projects/queries";

import { DueDate } from "./due-date";
import { ProgressBar } from "./progress-bar";
import { HEALTH_TONE, STATUS_TONE } from "./tones";

/** The list of projects: a table, or cards on a phone. */
export function ProjectTable({
  rows,
  sort,
  hrefFor,
}: {
  rows: ProjectRow[];
  sort: ProjectSort;
  hrefFor: (sort: string) => string;
}) {
  const heading = (by: ProjectSort["by"], label: string, className?: string) => {
    const current = sort.by === by;
    const first = by === "name" || by === "target" ? "asc" : "desc";
    const next = current ? (sort.direction === "asc" ? "desc" : "asc") : first;
    const Arrow = sort.direction === "asc" ? ArrowUp : ArrowDown;
    return (
      <th
        className={className}
        aria-sort={current ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      >
        <Link href={hrefFor(`${by}-${next}`)} className="inline-flex items-center gap-1 hover:text-ink">
          {label}
          {current ? <Arrow size={13} aria-hidden /> : null}
        </Link>
      </th>
    );
  };

  return (
    <>
      <div className="card overflow-hidden max-md:hidden">
        <TableWrap>
          <table className="tbl min-w-[1060px] table-fixed">
            <thead>
              <tr>
                {heading("name", "Project")}
                <th className="w-32">Owner</th>
                <th className="w-36">Phase</th>
                <th className="w-28">Status</th>
                <th className="w-26">Health</th>
                {heading("progress", "Progress", "w-36")}
                {heading("target", "Target end", "w-48")}
                <th className="w-26 text-right!">Open tasks</th>
                <th className="w-22 text-right!">Blockers</th>
                {heading("activity", "Activity", "w-24")}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/projects/${p.id}`} className="link block truncate" title={p.name}>
                      {p.name}
                    </Link>
                    {p.organizationName ? (
                      <span className="block truncate text-[12.5px] text-ink-3" title={p.organizationName}>
                        {p.organizationName}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {p.ownerName ? (
                      <span className="flex items-center gap-1.5">
                        <PersonAvatar name={p.ownerName} size={22} />
                        <span className="truncate">{p.ownerName}</span>
                      </span>
                    ) : (
                      <span className="text-ink-3">Nobody</span>
                    )}
                  </td>
                  <td>
                    <span className="block truncate" title={p.currentPhaseName ?? undefined}>
                      {p.currentPhaseName ?? <span className="text-ink-3">None</span>}
                    </span>
                  </td>
                  <td>
                    <Pill tone={STATUS_TONE[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Pill>
                  </td>
                  <td>
                    <Pill tone={HEALTH_TONE[p.health]}>{PROJECT_HEALTH_LABELS[p.health]}</Pill>
                  </td>
                  <td>
                    <ProgressBar value={p.progress} />
                  </td>
                  <td>
                    <DueDate date={p.endDate} finished={p.status === "completed"} className="text-[13px]" />
                  </td>
                  <td className="t-num text-right">{p.openTaskCount}</td>
                  <td className="t-num text-right">
                    {p.blockerCount > 0 ? (
                      <span className="font-semibold text-crit-text">{p.blockerCount}</span>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="t-num text-ink-3!">{formatRelative(p.lastActivityAt ?? p.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
      <ul className="grid gap-2 md:hidden">
        {rows.map((p) => (
          <li key={p.id} className="card relative grid gap-2 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/projects/${p.id}`} className="font-semibold break-words after:absolute after:inset-0">
                  {p.name}
                </Link>
                <p className="truncate text-[13px] text-ink-3">
                  {[p.organizationName, p.currentPhaseName].filter(Boolean).join(" · ") || "No company"}
                </p>
              </div>
              <Pill tone={STATUS_TONE[p.status]} className="shrink-0">
                {PROJECT_STATUS_LABELS[p.status]}
              </Pill>
            </div>
            <ProgressBar value={p.progress} />
            <p className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <DueDate date={p.endDate} finished={p.status === "completed"} none="No target end" />
              <Pill tone={HEALTH_TONE[p.health]}>{PROJECT_HEALTH_LABELS[p.health]}</Pill>
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
