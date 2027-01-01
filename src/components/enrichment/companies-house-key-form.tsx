"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { saveCompaniesHouseKey } from "@/lib/enrichment/settings-actions";
import { useActionForm } from "@/lib/use-action-form";

/** The key for the Companies House API. It is tried out before it is saved. */
export function CompaniesHouseKeyForm({ hasKey }: { hasKey: boolean }) {
  const [open, setOpen] = useState(!hasKey);
  const { state, pending, onSubmit } = useActionForm(saveCompaniesHouseKey, {
    onSuccess: () => {
      setOpen(false);
      toast.success("Companies House is connected");
    },
  });

  if (!open) {
    return (
      <button type="button" className="btn btn-sm pointer-coarse:h-10" onClick={() => setOpen(true)}>
        Change key
      </button>
    );
  }
  return (
    <form onSubmit={onSubmit} className="grid w-full gap-4">
      <ol className="grid list-decimal gap-1 pl-5 text-[13.5px] text-ink-2">
        <li>
          Sign in at{" "}
          <a href="https://developer.company-information.service.gov.uk/" target="_blank" rel="noreferrer" className="link">
            developer.company-information.service.gov.uk
          </a>
          . It is free.
        </li>
        <li>Create an application and choose the live environment.</li>
        <li>Open it, choose “Create new key”, and pick the key type “API key”.</li>
        <li>Copy the key into the box below.</li>
      </ol>
      <Field label="API key" htmlFor="companies-house-key" error={state?.fieldErrors?.key}>
        <input
          id="companies-house-key"
          name="key"
          type="password"
          className="input"
          autoComplete="off"
          aria-invalid={Boolean(state?.fieldErrors?.key)}
        />
      </Field>
      {state?.fieldErrors ? null : <FormError>{state?.error}</FormError>}
      <div className="flex gap-2">
        <SubmitButton tone="plain" pending={pending} pendingLabel="Testing the key…">
          Test and save
        </SubmitButton>
        {hasKey ? (
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setOpen(false)}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
