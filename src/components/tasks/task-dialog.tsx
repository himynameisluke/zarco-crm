"use client";

import { useId, useState } from "react";

import { deleteTask, updateTask } from "@/app/(app)/tasks/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { businessDateString } from "@/lib/dates/business";
import { formatWeekday } from "@/lib/dates/calendar";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/lib/projects/labels";
import { dueTime } from "@/lib/tasks/due";
import type { TaskItem } from "@/lib/tasks/queries";
import { useActionForm } from "@/lib/use-action-form";

import { DueInput } from "./due-input";
import { SubjectPicker } from "./subject-picker";
import type { TaskPerson } from "./task-add";

/** A due date as the box takes it, so that saving without touching it changes nothing. */
function dueText(dueAt: Date | null): string {
  if (!dueAt) return "";
  const time = dueTime(dueAt);
  const day = formatWeekday(businessDateString(dueAt));
  return time ? `${day}, ${time}` : day;
}

type TaskDialogProps = { task: TaskItem; people: TaskPerson[]; onClose: () => void };

/** Everything about one task. */
export function TaskDialog({ task, people, onClose }: TaskDialogProps) {
  const id = useId();
  const form = useActionForm(updateTask.bind(null, task.id), { onSuccess: onClose });
  // The one that the fields were filled in from, even if the page behind is refreshed.
  const [version] = useState(task.version);
  const errors = form.state?.fieldErrors;
  const gone = task.assignedTo && !people.some((p) => p.id === task.assignedTo);
  return (
    <Dialog open onOpenChange={(open) => !open && !form.pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit task</DialogTitle>
          <DialogDescription className="sr-only">Change the task, then save it.</DialogDescription>
        </DialogHeader>
        <form {...form.props} noValidate className="grid gap-4">
          <input type="hidden" name="version" value={version} />
          <FormError>{form.state?.fieldErrors ? null : form.state?.error}</FormError>
          <Field label="What needs doing" htmlFor={`${id}-title`} error={errors?.title}>
            <input
              id={`${id}-title`}
              name="title"
              defaultValue={task.title}
              maxLength={500}
              aria-invalid={Boolean(errors?.title)}
              className="input"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Due" htmlFor={`${id}-due`} optional>
              <DueInput id={`${id}-due`} defaultValue={dueText(task.dueAt)} error={errors?.due} />
            </Field>
            <Field label="Who it is for" htmlFor={`${id}-who`} error={errors?.assignedTo}>
              <select id={`${id}-who`} name="assignedTo" defaultValue={gone ? "" : (task.assignedTo ?? "none")} className="input">
                {gone ? (
                  <option value="" disabled>
                    {task.assigneeName}
                  </option>
                ) : null}
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="none">Nobody yet</option>
              </select>
            </Field>
            <Field label="Priority" htmlFor={`${id}-priority`}>
              <select id={`${id}-priority`} name="priority" defaultValue={task.priority} className="input">
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </Field>
            {task.status === "done" || task.status === "cancelled" ? null : (
              <Field label="Status" htmlFor={`${id}-status`}>
                <select id={`${id}-status`} name="status" defaultValue={task.status} className="input">
                  {(["todo", "in_progress", "blocked"] as const).map((s) => (
                    <option key={s} value={s}>
                      {TASK_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          <Field label="What it is about" optional error={errors?.subjectId}>
            <SubjectPicker
              defaultValue={
                task.subject && {
                  type: task.subject.type,
                  option: { id: task.subject.id, label: task.subject.name },
                }
              }
            />
          </Field>
          <Field label="Notes" htmlFor={`${id}-notes`} optional>
            <textarea
              id={`${id}-notes`}
              name="description"
              defaultValue={task.description ?? ""}
              maxLength={10_000}
              rows={3}
              className="input"
            />
          </Field>
          <DialogFooter className="sm:justify-between">
            <ConfirmButton
              action={() => deleteTask(task.id)}
              title={`Delete “${task.title}”?`}
              description="It goes for everyone, and cannot be brought back. If it is finished, tick it off instead."
              confirmLabel="Delete task"
              successMessage="Task deleted"
              className="btn btn-ghost text-crit-text"
            >
              Delete
            </ConfirmButton>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button type="button" className="btn" disabled={form.pending} onClick={onClose}>
                Cancel
              </button>
              <SubmitButton pending={form.pending}>Save task</SubmitButton>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
