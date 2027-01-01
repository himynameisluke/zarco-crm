"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { saveLicensingConnection } from "@/lib/licensing/actions";
import { useActionForm } from "@/lib/use-action-form";

/** The portal's address and key. They are tried out before anything is saved. */
export function ConnectionForm({ url, hasKey }: { url?: string; hasKey: boolean }) {
  const [open, setOpen] = useState(!hasKey);
  const { state, pending, onSubmit } = useActionForm(saveLicensingConnection, {
    onSuccess: () => {
      setOpen(false);
      toast.success("Connected. Licences and invoices are up to date.");
    },
  });

  if (!open) {
    return (
      <button type="button" className="btn btn-sm pointer-coarse:h-10" onClick={() => setOpen(true)}>
        Change address or key
      </button>
    );
  }
  return (
    <form onSubmit={onSubmit} className="grid w-full gap-4">
      <Field
        label="Portal address"
        htmlFor="licensing-url"
        hint="Starts with https://"
        error={state?.fieldErrors?.url}
      >
        <input
          id="licensing-url"
          name="url"
          className="input"
          inputMode="url"
          autoComplete="off"
          defaultValue={url}
          placeholder="https://control.example.co.uk"
          aria-invalid={Boolean(state?.fieldErrors?.url)}
        />
      </Field>
      <Field
        label="Key"
        htmlFor="licensing-key"
        hint={
          hasKey
            ? "Leave empty to keep the saved key."
            : "Ask whoever looks after the portal for a read-only key. The CRM only reads, so it needs no more than that."
        }
        error={state?.fieldErrors?.key}
      >
        <input
          id="licensing-key"
          name="key"
          type="password"
          className="input"
          autoComplete="off"
          aria-invalid={Boolean(state?.fieldErrors?.key)}
        />
      </Field>
      {state?.fieldErrors ? null : <FormError>{state?.error}</FormError>}
      <div className="flex gap-2">
        <SubmitButton tone="plain" pending={pending} pendingLabel="Testing the connection…">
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
