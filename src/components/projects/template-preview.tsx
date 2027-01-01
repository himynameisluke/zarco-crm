import { Flag, ListChecks } from "lucide-react";

import { formatDateShort } from "@/lib/format";
import { expandTemplate, type TemplateItemInput } from "@/lib/projects/template";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** What a template will add to a project that starts on this day. */
export function TemplatePreview({ items, startDate }: { items: TemplateItemInput[]; startDate: string }) {
  const { phases, milestones, tasks } = expandTemplate(items, startDate);
  const work = [
    ...milestones.map((m) => ({ ...m, kind: "milestone" as const })),
    ...tasks.map((t) => ({ ...t, kind: "task" as const })),
  ].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const groups = [...phases.map((p) => p.name), null]
    .map((name) => ({ name, work: work.filter((w) => w.phaseName === name) }))
    .filter((group) => group.name !== null || group.work.length > 0);

  return (
    <details className="mt-4 rounded-md border border-line-soft" open>
      <summary className="cursor-pointer px-3 py-2.5 text-[13.5px] font-semibold">
        {count(phases.length, "phase")}, {count(milestones.length, "milestone")} and {count(tasks.length, "task")}
      </summary>
      <ol className="grid max-h-96 gap-4 overflow-y-auto border-t border-line-soft px-3 py-3">
        {groups.map((group) => (
          <li key={group.name ?? ""}>
            <p className="text-[13.5px] font-semibold">{group.name ?? "No phase"}</p>
            <ul className="mt-1 grid gap-1">
              {group.work.map((w, i) => (
                <li key={i} className="flex items-start gap-2 text-[13.5px]">
                  {w.kind === "milestone" ? (
                    <Flag size={14} className="mt-[3px] shrink-0 text-ink-3" aria-label="Milestone" />
                  ) : (
                    <ListChecks size={14} className="mt-[3px] shrink-0 text-ink-4" aria-label="Task" />
                  )}
                  <span className="min-w-0 flex-1 break-words">{w.name}</span>
                  <span className="t-num shrink-0 text-ink-3">{w.due ? formatDateShort(w.due) : "No date"}</span>
                </li>
              ))}
              {group.work.length === 0 ? <li className="text-[13px] text-ink-3">Nothing planned</li> : null}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
