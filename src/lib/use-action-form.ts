"use client";

import { useActionState, useTransition, type FormEvent } from "react";

import type { FormState } from "@/lib/forms";

type FormAction = (state: FormState, payload: FormData) => FormState | void | Promise<FormState | void>;

/**
 * For every form that can fail. It keeps what was typed when the action
 * returns an error: React 19 empties a `<form action={fn}>` after each
 * submission, failed ones included.
 *
 *   const form = useActionForm(saveDeal.bind(null, deal.id));
 *   <form onSubmit={form.onSubmit}> … error={form.state?.fieldErrors?.name}
 *   <SubmitButton pending={form.pending}>Save</SubmitButton>
 *
 * An action that redirects never comes back. For one that stays on the page,
 * `onSuccess` runs when it returns no error: empty the form or close the
 * dialog there.
 */
export function useActionForm(
  action: FormAction,
  { onSuccess }: { onSuccess?: (form: HTMLFormElement) => void } = {},
) {
  const [isTransitionPending, startTransition] = useTransition();
  const [state, dispatch, isActionPending] = useActionState(
    async (previous: FormState, { data, form }: { data: FormData; form: HTMLFormElement }) => {
      const result = (await action(previous, data)) ?? null;
      if (!result?.error) onSuccess?.(form);
      return result;
    },
    null,
  );

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    // The button pressed matters: "Save" and "Save and send" share one form.
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    startTransition(() => dispatch({ data, form }));
  }

  return { state, pending: isActionPending || isTransitionPending, onSubmit };
}
