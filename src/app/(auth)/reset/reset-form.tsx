"use client";

import { resetPassword } from "@/app/(auth)/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { PASSWORD_MIN } from "@/lib/password";
import { useActionForm } from "@/lib/use-action-form";

export function ResetForm({ email }: { email: string }) {
  const form = useActionForm(resetPassword);
  return (
    <form onSubmit={form.onSubmit} className="grid gap-4">
      {/* So that a password manager saves the new password against the right account. */}
      <input type="hidden" name="username" value={email} autoComplete="username" />
      <Field label="New password" htmlFor="password" hint={`At least ${PASSWORD_MIN} characters. Three or four words work well.`}>
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          required
          autoFocus
        />
      </Field>
      <FormError>{form.state?.error}</FormError>
      <SubmitButton pending={form.pending}>Save password</SubmitButton>
    </form>
  );
}
