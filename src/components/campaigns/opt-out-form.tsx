"use client";

import { toast } from "sonner";

import { addOptOuts } from "@/app/(app)/campaigns/opt-outs/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { useActionForm } from "@/lib/use-action-form";

/** Opts out one address, or as many as are pasted. */
export function OptOutForm() {
  const form = useActionForm(addOptOuts, {
    onSuccess: (element) => {
      element.reset();
      toast.success("Opted out");
    },
  });
  return (
    <form {...form.props} data-unsaved="outlives-filters" className="grid gap-3">
      <Field label="Email addresses" htmlFor="emails" hint="One, or paste as many as you like.">
        <textarea id="emails" name="emails" rows={4} className="input" required placeholder="jo@example.co.uk" />
      </Field>
      <Field label="Why" htmlFor="detail" optional>
        <input id="detail" name="detail" className="input" maxLength={300} autoComplete="off" placeholder="Asked on the phone" />
      </Field>
      <FormError>{form.state?.error}</FormError>
      <SubmitButton pending={form.pending} className="justify-self-end">
        Opt them out
      </SubmitButton>
    </form>
  );
}
