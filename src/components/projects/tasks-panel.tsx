"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Check, ListChecks, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { deleteTask, saveTask, setTasks } from "@/app/(app)/projects/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { SelectFilter, useQueryFilter } from "@/components/kit/list-filters";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { businessDateString } from "@/lib/dates/business";
import { formVersion } from "@/lib/forms";
import {
  isOpenTaskStatus,
  optionsOf,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type Option,
  type TaskStatusValue,
} from "@/lib/projects/labels";
import type { ProjectDetail } from "@/lib/projects/queries";
import { groupTasks } from "@/lib/projects/task-groups";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

import { DueDate } from "./due-date";
import { FormDialog, SelectField } from "./form-dialog";
import { PRIORITY_TONE } from "./tones";

type Task = ProjectDetail["tasks"][number];
type TaskPatch = { status?: TaskStatusValue; assignedTo?: string | null };

type TasksPanelProps = {
  projectId: string;
  tasks: Task[];
  phases: Option[];
  milestones: Option[];
  people: Option[];
};

/** A project's tasks by phase. Tick one to finish it, or choose several to change together. */
export function TasksPanel({ projectId, tasks: saved, phases, milestones, people }: TasksPanelProps) {
  const { params } = useQueryFilter();
  const [, startTransition] = useTransition();
  const [tasks, show] = useOptimistic(saved, (before, { ids, patch }: { ids: string[]; patch: TaskPatch }) =>
    before.map((task) => (ids.includes(task.id) ? { ...task, ...patch } : task)),
  );
  const [chosen, setChosen] = useState<string[]>([]);
  const [editing, setEditing] = useState<Task | null>(null);

  const wants = (param: string, value: string | null) => {
    const wanted = params.get(param);
    return !wanted || (wanted === "none" ? value === null : wanted === value);
  };
  const shown = tasks.filter(
    (task) =>
      wants("status", task.status) &&
      wants("person", task.assignedTo) &&
      wants("phase", task.projectPhaseId) &&
      wants("milestone", task.milestoneId),
  );
  const groups = groupTasks(
    shown,
    phases.map(({ value, label }) => ({ id: value, name: label })),
  );
  // One that somebody else has deleted, or that the filters hide, is not chosen any more.
  const selected = chosen.filter((id) => shown.some((task) => task.id === id));
  const finishedWanted = ["done", "cancelled"].includes(params.get("status") ?? "");

  function change(ids: string[], patch: TaskPatch) {
    startTransition(async () => {
      show({ ids, patch });
      const { error } = await setTasks(projectId, ids, patch);
      if (error) toast.error(error);
    });
  }
  function changeSelected(patch: TaskPatch) {
    change(selected, patch);
    setChosen([]);
  }

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      projectId={projectId}
      person={people.find((p) => p.value === task.assignedTo)?.label}
      milestone={milestones.find((m) => m.value === task.milestoneId)?.label}
      chosen={selected.includes(task.id)}
      onChoose={(on) => setChosen(on ? [...selected, task.id] : selected.filter((id) => id !== task.id))}
      onChange={(patch) => change([task.id], patch)}
      onEdit={() => setEditing(task)}
    />
  );

  return (
    <div className="grid gap-4">
      <Section title="Add a task">
        <QuickAdd projectId={projectId} phases={phases} people={people} />
      </Section>

      {saved.length === 0 ? (
        <div className="card">
          <EmptyState icon={ListChecks} title="No tasks yet" description="Add the first one above." />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SelectFilter
              param="status"
              label="Status"
              anyLabel="Any status"
              options={optionsOf(TASK_STATUS_LABELS)}
            />
            <SelectFilter
              param="person"
              label="Person"
              anyLabel="Anyone"
              options={[...people, { value: "none", label: "Nobody" }]}
            />
            {phases.length > 0 ? (
              <SelectFilter
                param="phase"
                label="Phase"
                anyLabel="Any phase"
                options={[...phases, { value: "none", label: "No phase" }]}
              />
            ) : null}
            {milestones.length > 0 ? (
              <SelectFilter param="milestone" label="Milestone" anyLabel="Any milestone" options={milestones} />
            ) : null}
          </div>

          {selected.length > 0 ? (
            <div
              role="region"
              aria-label="Change the chosen tasks"
              className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-petal-soft px-3 py-2"
            >
              <span className="font-semibold">
                {selected.length === 1 ? "1 task chosen" : `${selected.length} tasks chosen`}
              </span>
              <select
                aria-label="Set the status"
                className="input w-auto"
                value=""
                onChange={(e) => changeSelected({ status: e.target.value as TaskStatusValue })}
              >
                <option value="" disabled>
                  Set status
                </option>
                {optionsOf(TASK_STATUS_LABELS).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Give them to somebody"
                className="input w-auto"
                value=""
                onChange={(e) => changeSelected({ assignedTo: e.target.value === "none" ? null : e.target.value })}
              >
                <option value="" disabled>
                  Give to
                </option>
                {[...people, { value: "none", label: "Nobody" }].map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-ghost" onClick={() => setChosen([])}>
                Clear
              </button>
            </div>
          ) : null}

          {groups.length === 0 ? (
            <div className="card">
              <EmptyState icon={ListChecks} title="No tasks match" description="Try clearing a filter." />
            </div>
          ) : (
            groups.map((group) => (
              <Section
                key={group.id ?? "none"}
                title={group.name}
                flush
                action={<span className="t-num text-[13px] text-ink-3">{group.open.length} open</span>}
              >
                {group.open.length > 0 ? <ul className="border-t border-line-soft">{group.open.map(row)}</ul> : null}
                {group.finished.length > 0 ? (
                  <details open={finishedWanted} className="border-t border-line-soft">
                    <summary className="cursor-pointer px-4 py-2.5 text-[13px] text-ink-3 hover:text-ink">
                      Done and cancelled ({group.finished.length})
                    </summary>
                    <ul className="border-t border-line-soft">{group.finished.map(row)}</ul>
                  </details>
                ) : null}
              </Section>
            ))
          )}
        </>
      )}

      {editing ? (
        <TaskDialog
          projectId={projectId}
          task={editing}
          phases={phases}
          milestones={milestones}
          people={people}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function TaskRow({
  task,
  projectId,
  person,
  milestone,
  chosen,
  onChoose,
  onChange,
  onEdit,
}: {
  task: Task;
  projectId: string;
  person?: string;
  milestone?: string;
  chosen: boolean;
  onChoose: (on: boolean) => void;
  onChange: (patch: TaskPatch) => void;
  onEdit: () => void;
}) {
  const isDone = task.status === "done";
  const finished = !isOpenTaskStatus(task.status);
  return (
    <li
      className={cn(
        "flex items-start gap-3 border-b border-line-soft px-4 py-2.5 last:border-b-0 max-sm:flex-wrap",
        chosen && "bg-petal-soft/50",
      )}
    >
      <label className="-m-2 flex p-2 pointer-coarse:-m-3 pointer-coarse:p-3">
        <input
          type="checkbox"
          className="mt-1 size-4 accent-link"
          checked={chosen}
          onChange={(e) => onChoose(e.target.checked)}
          aria-label={`Choose ${task.title}`}
        />
      </label>
      <button
        type="button"
        role="checkbox"
        aria-checked={isDone}
        aria-label={`${task.title}: done`}
        title={isDone ? "Mark as not done" : "Mark as done"}
        onClick={() => onChange({ status: isDone ? "todo" : "done" })}
        className={cn(
          "relative mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5",
          isDone ? "border-ok bg-ok text-surface" : "border-line-2 hover:border-ok",
        )}
      >
        {isDone ? <Check size={12} strokeWidth={3} aria-hidden /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("font-medium break-words", finished && "text-ink-3 line-through")}>{task.title}</p>
        {task.description ? <p className="line-clamp-2 text-[13px] break-words text-ink-3">{task.description}</p> : null}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
          <DueDate date={task.dueAt} finished={finished} none="No due date" />
          <span>{person ?? "Nobody"}</span>
          {milestone ? <span className="break-words">For {milestone}</span> : null}
          {task.priority === "high" || task.priority === "urgent" ? (
            <Pill tone={PRIORITY_TONE[task.priority]}>{TASK_PRIORITY_LABELS[task.priority]}</Pill>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 max-sm:w-full max-sm:pl-10">
        <select
          aria-label={`Status of ${task.title}`}
          className="input h-8 w-auto text-[13px] max-sm:mr-auto pointer-coarse:h-10"
          value={task.status}
          onChange={(e) => onChange({ status: e.target.value as TaskStatusValue })}
        >
          {optionsOf(TASK_STATUS_LABELS).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Edit ${task.title}`} onClick={onEdit}>
          <Pencil size={15} aria-hidden />
        </button>
        <ConfirmButton
          action={() => deleteTask(projectId, task.id)}
          title="Delete this task?"
          description={`“${task.title}” is removed for everyone and cannot be brought back. To keep it on record, set it to cancelled.`}
          confirmLabel="Delete task"
          ariaLabel={`Delete ${task.title}`}
          className="btn btn-ghost btn-icon"
        >
          <Trash2 size={15} aria-hidden />
        </ConfirmButton>
      </div>
    </li>
  );
}

function QuickAdd({ projectId, phases, people }: Pick<TasksPanelProps, "projectId" | "phases" | "people">) {
  const form = useActionForm(saveTask.bind(null, projectId, null), {
    onSuccess: (element) => {
      // The person, phase and date stay, for the next task like it.
      const title = element.elements.namedItem("title") as HTMLInputElement;
      title.value = "";
      title.focus();
      toast.success("Task added");
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <form
      {...form.props}
      noValidate
      className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_160px_160px_160px_auto] lg:items-start"
    >
      <input type="hidden" name="priority" value="normal" />
      <Field label="What needs doing" htmlFor="new-task" error={errors?.title} className="max-lg:col-span-2">
        <input id="new-task" name="title" className="input" autoComplete="off" aria-invalid={Boolean(errors?.title)} />
      </Field>
      <Field label="Due" htmlFor="new-task-due" optional error={errors?.dueDay}>
        <input id="new-task-due" name="dueDay" type="date" className="input" aria-invalid={Boolean(errors?.dueDay)} />
      </Field>
      <SelectField
        label="Person"
        name="assignedTo"
        id="new-task-person"
        options={people}
        empty="Nobody"
        error={errors?.assignedTo}
      />
      <SelectField
        label="Phase"
        name="projectPhaseId"
        id="new-task-phase"
        options={phases}
        empty="No phase"
        error={errors?.projectPhaseId}
      />
      <div className="lg:pt-[25px]">
        <SubmitButton pending={form.pending} pendingLabel="Adding…">
          Add task
        </SubmitButton>
      </div>
      {form.state?.error && !errors ? (
        <div className="col-span-full">
          <FormError>{form.state.error}</FormError>
        </div>
      ) : null}
    </form>
  );
}

function TaskDialog({
  projectId,
  task,
  phases,
  milestones,
  people,
  onClose,
}: Omit<TasksPanelProps, "tasks"> & { task: Task; onClose: () => void }) {
  return (
    <FormDialog
      title="Edit task"
      action={saveTask.bind(null, projectId, task.id)}
      submitLabel="Save task"
      savedMessage="Task saved"
      onClose={onClose}
    >
      {(errors) => (
        <>
          <input type="hidden" name="version" value={formVersion(task.updatedAt)} />
          <Field label="What needs doing" htmlFor="title" error={errors?.title}>
            <input
              id="title"
              name="title"
              className="input"
              defaultValue={task.title}
              aria-invalid={Boolean(errors?.title)}
            />
          </Field>
          <Field label="Details" htmlFor="description" error={errors?.description} optional>
            <textarea
              id="description"
              name="description"
              className="input min-h-24"
              defaultValue={task.description ?? ""}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Due" htmlFor="dueDay" optional error={errors?.dueDay}>
              <input
                id="dueDay"
                name="dueDay"
                type="date"
                className="input"
                defaultValue={task.dueAt ? businessDateString(task.dueAt) : ""}
                aria-invalid={Boolean(errors?.dueDay)}
              />
            </Field>
            <SelectField
              label="Priority"
              name="priority"
              options={optionsOf(TASK_PRIORITY_LABELS)}
              defaultValue={task.priority}
              error={errors?.priority}
            />
            <SelectField
              label="Person"
              name="assignedTo"
              options={people}
              empty="Nobody"
              defaultValue={task.assignedTo}
              error={errors?.assignedTo}
            />
            <SelectField
              label="Phase"
              name="projectPhaseId"
              options={phases}
              empty="No phase"
              defaultValue={task.projectPhaseId}
              error={errors?.projectPhaseId}
            />
            <SelectField
              label="Milestone"
              name="milestoneId"
              options={milestones}
              empty="None"
              defaultValue={task.milestoneId}
              error={errors?.milestoneId}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}
