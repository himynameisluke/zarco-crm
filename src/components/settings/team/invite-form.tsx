"use client";

import { useState } from "react";

import { invite } from "@/app/(app)/settings/team/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { useActionForm } from "@/lib/use-action-form";
import type { WorkspaceRole } from "@/lib/workspace/current";
import { ROLES } from "@/lib/workspace/team-rules";

import { InviteLink } from "./invite-link";

export function InviteForm({ roles, workspaceName }: { roles: WorkspaceRole[]; workspaceName: string }) {
  const [sent, setSent] = useState<{ link: string; email: string }>();
  const [role, setRole] = useState<WorkspaceRole>("member");
  const form = useActionForm(
    async (_, data) => {
      const result = await invite(data);
      if (!("link" in result)) return result;
      setSent(result);
      return null;
    },
    { onSuccess: (element) => element.reset() },
  );

  return (
    <div className="grid gap-3">
      <form onSubmit={form.onSubmit} className="grid gap-3 sm:grid-cols-[1fr_150px_auto] sm:items-start">
        <Field label="Email" htmlFor="invite-email" error={form.state?.fieldErrors?.email}>
          <input id="invite-email" name="email" type="email" className="input" autoComplete="off" required />
        </Field>
        <Field label="Role" htmlFor="invite-role" error={form.state?.fieldErrors?.role}>
          <select
            id="invite-role"
            name="role"
            className="input"
            value={role}
            onChange={(e) => setRole(e.target.value as WorkspaceRole)}
          >
            {ROLES.filter((r) => roles.includes(r.value)).map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <SubmitButton pending={form.pending} pendingLabel="Making a link…" className="sm:mt-[25px]">
          Invite
        </SubmitButton>
      </form>
      <p className="text-[12.5px] text-ink-3">{ROLES.find((r) => r.value === role)?.can}</p>
      {form.state?.fieldErrors ? null : <FormError>{form.state?.error}</FormError>}
      {sent ? <InviteLink key={sent.link} {...sent} workspaceName={workspaceName} /> : null}
    </div>
  );
}
