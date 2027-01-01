"use client";

import { useEffect, useState, type FormEvent } from "react";

import type { FormState } from "@/lib/forms";
import { useActionForm } from "@/lib/use-action-form";

const LEAVE = "Leave without saving? What you typed will be lost.";

/**
 * useActionForm for the long forms. An error goes away when its field is
 * edited, and leaving the page half way through asks first.
 */
export function useRecordForm(action: (state: FormState, data: FormData) => Promise<FormState>) {
  const form = useActionForm(action);
  const [dirty, setDirty] = useState(false);
  const [edited, setEdited] = useState<{ since: FormState; names: readonly string[] }>({ since: null, names: [] });
  const names = edited.since === form.state ? edited.names : [];

  const errors = Object.fromEntries(
    Object.entries(form.state?.fieldErrors ?? {}).filter(([name]) => !names.includes(name)),
  );
  // With one field at fault, what it says under the field is enough. With none
  // left, "check the fields marked below" makes no sense.
  const error = form.state?.fieldErrors && Object.keys(errors).length < 2 ? undefined : form.state?.error;

  function edit(name: string) {
    setDirty(true);
    if (!names.includes(name)) setEdited({ since: form.state, names: [...names, name] });
  }

  const leaving = dirty && !form.pending;
  useEffect(() => {
    if (!leaving) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    // Links inside the app do not unload the page, so they have to be asked about here.
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a[href]");
      const opensElsewhere = e.metaKey || e.ctrlKey || e.shiftKey || link?.getAttribute("target") === "_blank";
      if (!link || opensElsewhere || window.confirm(LEAVE)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, [leaving]);

  return {
    pending: form.pending,
    error,
    errors,
    /** For a control that is not a plain input, such as a picker. */
    edit,
    formProps: {
      noValidate: true,
      onSubmit: form.onSubmit,
      onInput: (e: FormEvent<HTMLFormElement>) => edit((e.target as HTMLInputElement).name),
    },
  };
}
