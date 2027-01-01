"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import type { FormState } from "@/lib/forms";
import { useActionForm } from "@/lib/use-action-form";

type AnswerProps = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  /** Whether the quote can still be answered. */
  open: boolean;
  /** Changes when the quote does. */
  version: string;
  /** One of our own people looking at the client's page. They can see the form but not use it. */
  ours: boolean;
  company: string;
  total: string;
  hasTerms: boolean;
  /** What to show once it cannot be answered. */
  outcome: ReactNode;
};

/**
 * Where the client accepts or declines. It stays on the page afterwards, so
 * that somebody whose page was out of date sees why their answer did not count
 * beside what had already happened.
 */
export function Answer({ action, open, version, ours, company, total, hasTerms, outcome }: AnswerProps) {
  const form = useActionForm(action);
  const [declining, setDeclining] = useState(false);
  const errors = form.state?.fieldErrors;
  const root = useRef<HTMLFieldSetElement>(null);
  const disabled = form.pending;

  useEffect(() => {
    if (form.state?.fieldErrors) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form.state]);

  return (
    <fieldset ref={root} disabled={ours} className="grid min-w-0 gap-4 disabled:opacity-60">
      {/* A form-wide message. Mistakes in one field are shown beside it. */}
      {errors ? null : <FormError>{form.state?.error}</FormError>}
      {!open ? (
        <div aria-live="polite">{outcome}</div>
      ) : declining ? (
        <form key="decline" onSubmit={form.onSubmit} className="grid gap-4" noValidate>
          <h2 className="text-[17px] font-semibold">Decline this quote</h2>
          <Field label="Why is it not right for you?" htmlFor="reason" optional>
            <textarea id="reason" name="reason" className="input" maxLength={2000} disabled={disabled} autoFocus />
          </Field>
          <Field label="Your name" htmlFor="decline-name" optional>
            <input id="decline-name" name="name" className="input" autoComplete="name" maxLength={200} disabled={disabled} />
          </Field>
          <input type="hidden" name="decision" value="declined" />
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={form.pending} pendingLabel="Sending…" tone="danger">
              Decline quote
            </SubmitButton>
            <button type="button" className="btn" disabled={form.pending} onClick={() => setDeclining(false)}>
              Go back
            </button>
          </div>
        </form>
      ) : (
        <form key="accept" onSubmit={form.onSubmit} className="grid gap-4" noValidate>
          <h2 className="text-[17px] font-semibold">Accept this quote</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name" htmlFor="name" error={errors?.name}>
              <input
                id="name"
                name="name"
                className="input"
                autoComplete="name"
                maxLength={200}
                aria-invalid={Boolean(errors?.name)}
                disabled={disabled}
              />
            </Field>
            <Field label="Your email" htmlFor="email" error={errors?.email}>
              <input
                id="email"
                name="email"
                type="email"
                className="input"
                autoComplete="email"
                maxLength={320}
                aria-invalid={Boolean(errors?.email)}
                disabled={disabled}
              />
            </Field>
          </div>
          <div className="grid gap-1">
            <label className="flex min-h-10 items-start gap-2.5 py-1">
              {/* Agreeing to one version of a quote is not agreeing to the next. */}
              <input
                key={version}
                type="checkbox"
                name="agreed"
                value="yes"
                className="mt-0.5 size-[18px] shrink-0 accent-link"
                aria-invalid={Boolean(errors?.agreed)}
                disabled={disabled}
              />
              <span>
                I accept this quote of {total}
                {hasTerms ? " and its terms" : ""} for {company}.
              </span>
            </label>
            {errors?.agreed ? (
              <p role="alert" className="text-[12.5px] text-crit-text">
                {errors.agreed}
              </p>
            ) : null}
          </div>
          <input type="hidden" name="decision" value="accepted" />
          <p className="text-[12.5px] text-ink-3">
            We keep your name, email address, the time, your IP address and your browser as a record of the
            agreement.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton pending={form.pending} pendingLabel="Sending…">
              Accept quote
            </SubmitButton>
            <button type="button" className="btn" disabled={disabled} onClick={() => setDeclining(true)}>
              Decline
            </button>
          </div>
        </form>
      )}
    </fieldset>
  );
}
