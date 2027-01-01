"use client";

import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { saveResend } from "@/lib/marketing/resend-actions";
import { useActionForm } from "@/lib/use-action-form";

/** The key and the sender. A saved secret is never shown, only replaced. */
export function ResendForm({
  connection,
}: {
  connection: { fromEmail: string; fromName: string; hasWebhook: boolean } | null;
}) {
  const form = useActionForm(saveResend, {
    onSuccess: (element) => {
      for (const name of ["apiKey", "webhookSecret"]) {
        const input = element.elements.namedItem(name);
        if (input instanceof HTMLInputElement) input.value = "";
      }
      toast.success("Resend saved");
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <form onSubmit={form.onSubmit} className="grid gap-4">
      <Field
        label="API key"
        htmlFor="apiKey"
        error={errors?.apiKey}
        hint={
          connection
            ? "Saved. Leave this empty to keep it."
            : "In Resend, open API keys and make one with full access. It is kept encrypted and never shown again."
        }
      >
        <input id="apiKey" name="apiKey" type="password" className="input" autoComplete="off" required={!connection} placeholder={connection ? "••••••••" : "re_…"} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From address" htmlFor="resendFromEmail" error={errors?.fromEmail} hint="At a domain you have verified in Resend.">
          <input id="resendFromEmail" name="fromEmail" type="email" className="input" required defaultValue={connection?.fromEmail} autoComplete="off" placeholder="news@your-company.co.uk" />
        </Field>
        <Field label="From name" htmlFor="resendFromName" optional error={errors?.fromName}>
          <input id="resendFromName" name="fromName" className="input" maxLength={120} defaultValue={connection?.fromName} autoComplete="off" />
        </Field>
      </div>
      {connection ? (
        <Field
          label="Webhook signing secret"
          htmlFor="webhookSecret"
          optional
          error={errors?.webhookSecret}
          hint={connection.hasWebhook ? "Saved. Leave this empty to keep it." : "Only needed if you add the webhook in Resend yourself."}
        >
          <input id="webhookSecret" name="webhookSecret" type="password" className="input" autoComplete="off" placeholder={connection.hasWebhook ? "••••••••" : "whsec_…"} />
        </Field>
      ) : null}
      <FormError>{form.state?.error}</FormError>
      <SubmitButton tone="plain" pending={form.pending} pendingLabel="Checking the key…" className="justify-self-start">
        {connection ? "Save" : "Connect Resend"}
      </SubmitButton>
    </form>
  );
}
