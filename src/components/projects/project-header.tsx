"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { changeProject } from "@/app/(app)/projects/actions";
import { Field } from "@/components/kit/form";
import { Pill } from "@/components/kit/pill";
import { isHealthAdvisoryWorse, type HealthAdvisoriesResult } from "@/lib/projects/health";
import {
  optionsOf,
  PROJECT_HEALTH_LABELS,
  PROJECT_STATUS_LABELS,
  type Option,
  type ProjectHealthLabelValue,
  type ProjectStatusValue,
} from "@/lib/projects/labels";
import { openWork, type OpenWork } from "@/lib/projects/open-work";
import type { ProjectDetail } from "@/lib/projects/queries";
import { cn } from "@/lib/utils";

import { CompleteDialog } from "./complete-dialog";
import { ProgressBar } from "./progress-bar";

type Patch = Parameters<typeof changeProject>[1];
type HeaderProject = Pick<
  ProjectDetail["project"],
  "id" | "name" | "status" | "health" | "ownerId" | "startDate" | "endDate" | "currentPhaseId" | "progressManual"
>;

/** How a project stands. Everything here is saved as soon as it is changed. */
export function ProjectHeader({
  project: saved,
  phases,
  people,
  progress,
  work,
  advice,
}: {
  project: HeaderProject;
  phases: { id: string; name: string }[];
  people: Option[];
  progress: number | null;
  work: OpenWork;
  advice: HealthAdvisoriesResult;
}) {
  const [pending, startTransition] = useTransition();
  const [project, show] = useOptimistic(saved, (before, patch: Partial<HeaderProject>) => ({ ...before, ...patch }));
  const [completing, setCompleting] = useState(false);
  const left = openWork(work);

  function change(patch: Patch) {
    startTransition(async () => {
      // The progress comes back worked out, so it waits for the answer.
      if (patch.progressManual === undefined) show(patch as Partial<HeaderProject>);
      const { error } = await changeProject(project.id, patch);
      if (error) toast.error(error);
    });
  }

  function setStatus(status: ProjectStatusValue) {
    if (status === "completed" && left) setCompleting(true);
    else change({ status });
  }

  return (
    <section aria-label="Where it stands" aria-busy={pending} className="card mb-4 grid gap-4 p-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <HeaderSelect
          label="Status"
          value={project.status}
          options={optionsOf(PROJECT_STATUS_LABELS)}
          onChange={(value) => setStatus(value as ProjectStatusValue)}
        />
        <HeaderSelect
          label="Health"
          value={project.health}
          options={optionsOf(PROJECT_HEALTH_LABELS)}
          onChange={(value) => change({ health: value as ProjectHealthLabelValue })}
        />
        <HeaderSelect
          label="Owner"
          value={project.ownerId ?? ""}
          options={[{ value: "", label: "Nobody" }, ...people]}
          onChange={(ownerId) => change({ ownerId })}
        />
        <HeaderDate label="Start" saved={saved.startDate} onChange={(startDate) => change({ startDate })} />
        <HeaderDate label="Target end" saved={saved.endDate} onChange={(endDate) => change({ endDate })} />
      </div>

      {project.status !== "completed" && isHealthAdvisoryWorse(project.health, advice.suggestedHealth) ? (
        <div className="rounded-md bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text">
          <p>
            This looks <b>{PROJECT_HEALTH_LABELS[advice.suggestedHealth].toLowerCase()}</b>, going by{" "}
            {advice.advisories.length === 1 ? "one thing" : `${advice.advisories.length} things`}:
          </p>
          <ul className="list-disc pl-5">
            {advice.advisories.slice(0, 4).map((advisory) => (
              <li key={advisory.label} className="break-words">
                {advisory.label}
              </li>
            ))}
            {advice.advisories.length > 4 ? <li>and {advice.advisories.length - 4} more</li> : null}
          </ul>
        </div>
      ) : null}

      <PhaseSteps
        phases={phases}
        currentId={project.currentPhaseId}
        finished={project.status === "completed"}
        onChoose={(currentPhaseId) => change({ currentPhaseId })}
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Progress
          value={progress}
          manual={saved.progressManual}
          onSave={(progressManual) => change({ progressManual })}
        />
        {project.status === "completed" && left ? <Pill tone="warn">Completed with {left}</Pill> : null}
        {pending ? (
          <span role="status" className="flex items-center gap-1.5 text-[13px] text-ink-3">
            <Loader2 size={14} className="animate-spin" aria-hidden />
            Saving
          </span>
        ) : null}
      </div>

      {completing ? (
        <CompleteDialog
          name={project.name}
          work={work}
          onConfirm={() => change({ status: "completed" })}
          onClose={() => setCompleting(false)}
        />
      ) : null}
    </section>
  );
}

function HeaderSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  const id = `project-${label.toLowerCase()}`;
  return (
    <Field label={label} htmlFor={id}>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Saves when you leave it, because a date box reports every digit as a change. */
function HeaderDate({
  label,
  saved,
  onChange,
}: {
  label: string;
  saved: string | null;
  onChange: (value: string) => void;
}) {
  const id = `project-${label.toLowerCase().replace(" ", "-")}`;
  return (
    <Field label={label} htmlFor={id}>
      <input
        key={saved}
        id={id}
        type="date"
        className="input"
        defaultValue={saved ?? ""}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={(e) => {
          // A half-typed date reads as empty, which would take the old one away.
          if (e.target.validity.badInput) toast.error("Enter a real date");
          else if (e.target.value !== (saved ?? "")) onChange(e.target.value);
        }}
      />
    </Field>
  );
}

function PhaseSteps({
  phases,
  currentId,
  finished,
  onChoose,
}: {
  phases: { id: string; name: string }[];
  currentId: string | null;
  finished: boolean;
  onChoose: (id: string) => void;
}) {
  if (phases.length === 0) {
    return (
      <p className="text-[13.5px] text-ink-3">
        No phases yet.{" "}
        <Link href="/projects?view=board" className="link">
          Move the project to a phase on the board
        </Link>
        , and it takes the usual ones.
      </p>
    );
  }
  const current = phases.findIndex((phase) => phase.id === currentId);
  return (
    <ol aria-label="Phases" className="flex flex-wrap gap-1.5">
      {phases.map((phase, i) => {
        const isCurrent = !finished && i === current;
        const isDone = finished || i < current;
        return (
          <li key={phase.id} className="max-w-full">
            <button
              type="button"
              aria-current={isCurrent ? "step" : undefined}
              title={isCurrent ? undefined : `Move to ${phase.name}`}
              onClick={() => (isCurrent ? undefined : onChoose(phase.id))}
              className={cn(
                "flex h-8 max-w-full items-center gap-1.5 rounded-full border px-3 text-[13px] pointer-coarse:h-10",
                isCurrent && "border-petal bg-petal-soft font-semibold",
                isDone && "border-transparent bg-ok-bg text-ok-text",
                !isCurrent && !isDone && "border-line text-ink-3 hover:border-line-2 hover:text-ink",
              )}
            >
              {isDone ? <Check size={13} aria-label="Done" /> : <span className="t-num">{i + 1}</span>}
              <span className="truncate">{phase.name}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The share of tasks done, or a figure set by hand in its place. */
function Progress({
  value,
  manual,
  onSave,
}: {
  value: number | null;
  manual: number | null;
  onSave: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
      <span className="font-semibold text-ink-2">Progress</span>
      <ProgressBar value={value} className="w-44" />
      {editing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(String(new FormData(e.currentTarget).get("progress")));
            setEditing(false);
          }}
        >
          <input
            name="progress"
            type="number"
            min={0}
            max={100}
            step={1}
            autoFocus
            aria-label="Progress in per cent. Leave it empty to work it out from the tasks."
            placeholder="From tasks"
            defaultValue={manual ?? ""}
            className="input t-num w-28"
          />
          <button type="submit" className="btn btn-sm">
            Save
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <span className="text-ink-3">{manual === null ? "From the tasks done" : "Set by hand"}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
            {manual === null ? "Set by hand" : "Change"}
          </button>
          {manual === null ? null : (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSave("")}>
              Work it out from the tasks
            </button>
          )}
        </>
      )}
    </div>
  );
}
