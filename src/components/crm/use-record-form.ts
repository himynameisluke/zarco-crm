"use client";

import { useState, type FormEvent } from "react";

import type { FormState } from "@/lib/forms";
import { useActionForm } from "@/lib/use-action-form";

/** useActionForm for the long forms. An error goes away when its field is edited. */
export function useRecordForm(action: (state: FormState, data: FormData) => Promise<FormState>) {
  const form = useActionForm(action);
  const [edited, setEdited] = useState<{ since: FormState; names: readonly string[] }>({ since: null, names: [] });
  const names = edited.since === form.state ? edited.names : [];

  const errors = Object.fromEntries(
    Object.entries(form.state?.fieldErrors ?? {}).filter(([name]) => !names.includes(name)),
  );
  // With one field at fault, what it says under the field is enough. With none
  // left, "put right what is marked in red" makes no sense.
  const error = form.state?.fieldErrors && Object.keys(errors).length < 2 ? undefined : form.state?.error;

  function edit(name: string) {
    if (!names.includes(name)) setEdited({ since: form.state, names: [...names, name] });
  }

  return {
    pending: form.pending,
    error,
    errors,
    /** For a control that is not a plain input, such as a picker. */
    edit,
    formProps: {
      ...form.props,
      noValidate: true,
      onInput: (e: FormEvent<HTMLFormElement>) => edit((e.target as HTMLInputElement).name),
    },
  };
}
