"use client";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import type { SubjectRef } from "@/lib/crm/subjects";
import { useActionForm } from "@/lib/use-action-form";

import { addTask } from "./actions";

/** Adds a task about a record, for yourself. */
export function TaskAdd({ subject }: { subject: SubjectRef }) {
  const form = useActionForm(addTask.bind(null, subject), { onSuccess: (element) => element.reset() });
  const errors = form.state?.fieldErrors;
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2" aria-label="Add a task">
      <Field label="New task" htmlFor="new-task" error={errors?.title} className="col-span-2">
        <input id="new-task" name="title" className="input" maxLength={500} autoComplete="off" placeholder="What needs doing?" />
      </Field>
      <Field label="Due" htmlFor="new-task-due" error={errors?.due}>
        <input id="new-task-due" name="due" type="date" className="input" />
      </Field>
      <SubmitButton pending={form.pending} pendingLabel="Adding…" tone="plain" className="mt-[26px]">
        Add
      </SubmitButton>
      {form.state?.error && !errors ? <div className="col-span-2"><FormError>{form.state.error}</FormError></div> : null}
    </form>
  );
}
