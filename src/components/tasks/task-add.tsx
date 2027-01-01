"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { createTask } from "@/app/(app)/tasks/actions";
import { SubmitButton } from "@/components/kit/form";
import type { SubjectType } from "@/lib/crm/subjects";
import { useActionForm } from "@/lib/use-action-form";

import { DueInput } from "./due-input";
import { SubjectPicker } from "./subject-picker";

export type TaskPerson = { id: string; name: string };

type TaskAddProps = {
  people: TaskPerson[];
  /** Who it goes to unless changed: the person adding it. */
  userId: string;
  /** Fixed on a record's own page; otherwise there is a choice. */
  subject?: { type: SubjectType; id: string };
  primary?: boolean;
};

/** Adds a task in one line. */
export function TaskAdd({ people, userId, subject, primary }: TaskAddProps) {
  // Counting up gives every box a fresh start after a task is added.
  const [added, setAdded] = useState(0);
  const form = useActionForm(createTask, { onSuccess: () => setAdded((n) => n + 1) });
  const errors = form.state?.fieldErrors;
  return (
    <form
      key={added}
      {...form.props}
      // On the Tasks page it stays above the list. On a record it goes when another tab is opened.
      data-unsaved={subject ? undefined : "outlives-filters"}
      noValidate
      aria-label="Add a task"
      className="space-y-2"
    >
      <div className="flex flex-wrap items-start gap-2">
        <input
          name="title"
          required
          maxLength={500}
          autoFocus={added > 0}
          aria-label="What needs doing"
          aria-invalid={Boolean(errors?.title)}
          placeholder="What needs doing?"
          autoComplete="off"
          className="input min-w-48 flex-[3_1_12rem]"
        />
        <DueInput error={errors?.due} className="min-w-44 flex-[1_1_11rem]" />
        {people.length > 1 ? (
          <select name="assignedTo" aria-label="Who it is for" defaultValue={userId} className="input w-auto">
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === userId ? "Me" : p.name}
              </option>
            ))}
            <option value="none">Nobody yet</option>
          </select>
        ) : (
          <input type="hidden" name="assignedTo" value={userId} />
        )}
        {subject ? (
          <>
            <input type="hidden" name="subjectType" value={subject.type} />
            <input type="hidden" name="subjectId" value={subject.id} />
          </>
        ) : (
          <div className="min-w-36 flex-[1_1_9rem]">
            <SubjectPicker />
          </div>
        )}
        <SubmitButton pending={form.pending} pendingLabel="Adding…" tone={primary ? "primary" : "plain"}>
          <Plus size={15} aria-hidden />
          Add task
        </SubmitButton>
      </div>
      {form.state?.error && !errors?.due ? (
        <p role="alert" className="text-[13px] text-crit-text">
          {form.state.error}
        </p>
      ) : null}
    </form>
  );
}
