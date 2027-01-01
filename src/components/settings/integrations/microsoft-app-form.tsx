"use client";

import { useState } from "react";
import { toast } from "sonner";

import { removeMicrosoftApp, saveMicrosoftApp } from "@/app/(app)/settings/integrations/microsoft-actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { CopyButton } from "@/components/settings/copy-button";
import { useActionForm } from "@/lib/use-action-form";

type Props = {
  tenantId: string;
  clientId: string;
  isSetUp: boolean;
  /** How many mailboxes would be disconnected by removing it. */
  connected: number;
  redirectUri: string;
  permissions: string[];
};

/** The Entra app registration that lets the CRM talk to Microsoft 365. Done once, by an admin. */
export function MicrosoftAppForm({ tenantId, clientId, isSetUp, connected, redirectUri, permissions }: Props) {
  const [open, setOpen] = useState(!isSetUp);
  const form = useActionForm(saveMicrosoftApp, {
    onSuccess: () => toast.success("Microsoft accepted the app. Everyone can connect their mailbox now."),
  });
  const errors = form.state?.fieldErrors ?? {};

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[13.5px] text-ink-3">Set up for the whole team.</p>
        <button type="button" className="btn btn-sm pointer-coarse:h-10" onClick={() => setOpen(true)}>
          Change
        </button>
        <ConfirmButton
          action={removeMicrosoftApp}
          title="Remove the Microsoft 365 app?"
          description={`${
            connected === 0
              ? "No mailbox can be connected until it is set up again."
              : `${connected === 1 ? "The connected mailbox stops" : `All ${connected} connected mailboxes stop`} syncing, and nobody can send from the CRM until it is set up again.`
          } Email that is in the CRM already stays.`}
          confirmLabel="Remove app"
          successMessage="Microsoft 365 app removed"
          className="btn btn-sm btn-ghost pointer-coarse:h-10"
        >
          Remove
        </ConfirmButton>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <ol className="grid list-decimal gap-2 pl-5 text-ink-2 marker:text-ink-4">
        <li>
          Sign in to{" "}
          <a className="link" href="https://entra.microsoft.com" target="_blank" rel="noreferrer">
            entra.microsoft.com
          </a>{" "}
          as an administrator. Open App registrations and choose New registration.
        </li>
        <li>
          Name it Zarco CRM, and choose accounts in this organisational directory only. Under Redirect URI choose Web and
          paste this address:
          <span className="mt-1.5 flex items-center gap-2">
            <code className="t-code min-w-0 rounded-md bg-sunken px-2 py-1 [overflow-wrap:anywhere]">{redirectUri}</code>
            <CopyButton text={redirectUri} />
          </span>
        </li>
        <li>
          In API permissions, add these from Microsoft Graph as delegated permissions, then choose Grant admin consent:{" "}
          {permissions.join(", ")}.
        </li>
        <li>In Certificates &amp; secrets, make a new client secret and copy its Value straight away. It is shown once.</li>
        <li>Copy the two IDs from the app&apos;s Overview page into here.</li>
      </ol>
      <form {...form.props} className="grid gap-3">
        <Field label="Directory (tenant) ID" htmlFor="ms-tenant" error={errors.tenantId}>
          <input id="ms-tenant" name="tenantId" className="input" defaultValue={tenantId} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Application (client) ID" htmlFor="ms-client" error={errors.clientId}>
          <input id="ms-client" name="clientId" className="input" defaultValue={clientId} autoComplete="off" spellCheck={false} />
        </Field>
        <Field
          label="Client secret"
          htmlFor="ms-secret"
          error={errors.clientSecret}
          hint={isSetUp ? "Saved, and never shown again. Leave it empty to keep it." : "The Value, not the Secret ID."}
        >
          <input id="ms-secret" name="clientSecret" type="password" className="input" autoComplete="new-password" />
        </Field>
        <FormError>{form.state?.error}</FormError>
        <div className="flex justify-end gap-2">
          {isSetUp ? (
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          ) : null}
          <SubmitButton pending={form.pending} pendingLabel="Checking with Microsoft…" tone={isSetUp ? "plain" : "primary"}>
            Save
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
