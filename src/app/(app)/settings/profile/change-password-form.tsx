"use client";

import { toast } from "sonner";

import { changePassword } from "@/app/(auth)/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { PASSWORD_MIN } from "@/lib/password";
import { useActionForm } from "@/lib/use-action-form";

export function ChangePasswordForm({ email }: { email: string }) {
  const form = useActionForm(changePassword, {
    onSuccess: (element) => {
      element.reset();
      toast.success("Password changed. Your other devices are signed out.");
    },
  });
  const errors = form.state?.fieldErrors;

  return (
    <form {...form.props} className="grid max-w-sm gap-4">
      {/* So that a password manager saves the new password against the right account. */}
      <input type="hidden" name="username" value={email} autoComplete="username" />
      <Field label="Current password" htmlFor="current" error={errors?.current}>
        <input id="current" name="current" type="password" className="input" autoComplete="current-password" required />
      </Field>
      <Field
        label="New password"
        htmlFor="password"
        error={errors?.password}
        hint={`At least ${PASSWORD_MIN} characters. Three or four words work well.`}
      >
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          required
        />
      </Field>
      {errors ? null : <FormError>{form.state?.error}</FormError>}
      <div className="flex justify-end">
        <SubmitButton pending={form.pending}>Change password</SubmitButton>
      </div>
    </form>
  );
}
