"use client";

import { useActionState, useEffect, useRef, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";

import { useUnsavedWarning } from "@/components/kit/unsaved";
import type { FormState } from "@/lib/forms";

/** The connection dropped, or the server fell over. It can have been saved all the same. */
const NO_ANSWER =
  "That did not go through, so it may not be saved. Check your connection and try again. If it keeps happening, copy what you typed and reload the page.";

type FormAction = (state: FormState, payload: FormData) => FormState | void | Promise<FormState | void>;

/**
 * For every form that can fail. It keeps what was typed when the action
 * returns an error: React 19 empties a `<form action={fn}>` after each
 * submission, failed ones included.
 *
 *   const form = useActionForm(saveDeal.bind(null, deal.id));
 *   <form {...form.props}> … error={form.state?.fieldErrors?.name}
 *   <SubmitButton pending={form.pending}>Save</SubmitButton>
 *
 * It keeps it when the action gets no answer as well, and asks before somebody
 * leaves the page with something typed and not saved. After a save that is
 * refused, the cursor goes to the first `Field` with an error. On the pages for
 * people outside the team, use `onSubmit` alone: they may just leave.
 *
 * An action that redirects never comes back. For one that stays on the page,
 * `onSuccess` runs when it returns no error: empty the form or close the
 * dialog there.
 */
export function useActionForm(
  action: FormAction,
  { onSuccess }: { onSuccess?: (form: HTMLFormElement) => void } = {},
) {
  const { ref, sent, refused, settled } = useUnsavedWarning();
  const submitted = useRef<HTMLFormElement>(null);
  const [isTransitionPending, startTransition] = useTransition();
  const [state, dispatch, isActionPending] = useActionState(
    async (previous: FormState, { data, form }: { data: FormData; form: HTMLFormElement }) => {
      let result: FormState;
      try {
        result = (await action(previous, data)) ?? null;
      } catch (error) {
        // A redirect after saving arrives as an error too. Anything else would
        // replace the page with an error message, and what was typed with it.
        unstable_rethrow(error);
        console.error(error);
        result = { error: NO_ANSWER };
      }
      if (result?.error) {
        refused();
      } else {
        onSuccess?.(form);
        settled();
      }
      return result;
    },
    null,
  );

  useEffect(() => {
    if (state?.error && submitted.current) showWhatIsWrong(submitted.current);
  }, [state]);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    submitted.current = form;
    // The button pressed matters: "Save" and "Save and send" share one form.
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    sent();
    startTransition(() => dispatch({ data, form }));
  }

  return { state, pending: isActionPending || isTransitionPending, onSubmit, props: { ref, onSubmit } };
}

/** Goes to the first thing to put right, or to the message when it is not about one box. */
export function showWhatIsWrong(form: HTMLElement) {
  const wrong = form.querySelector<HTMLElement>('[aria-invalid="true"]');
  const folded = wrong?.closest("details");
  if (folded) folded.open = true;
  if (wrong) wrong.focus();
  else form.querySelector('[role="alert"]')?.scrollIntoView({ block: "nearest" });
}
