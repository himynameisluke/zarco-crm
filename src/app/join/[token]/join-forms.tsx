"use client";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { PASSWORD_MIN } from "@/lib/password";
import { useActionForm } from "@/lib/use-action-form";

import { createAccountAndJoin, joinTeam } from "./actions";

export function JoinForm({ token }: { token: string }) {
  const form = useActionForm(() => joinTeam(token));
  return (
    <form onSubmit={form.onSubmit} className="grid gap-3">
      <FormError>{form.state?.error}</FormError>
      <SubmitButton pending={form.pending} pendingLabel="Joining…">
        Join
      </SubmitButton>
    </form>
  );
}

export function NewAccountForm({ token, email }: { token: string; email: string }) {
  const form = useActionForm(createAccountAndJoin.bind(null, token));
  return (
    <form onSubmit={form.onSubmit} className="grid gap-4">
      <Field label="Email" htmlFor="email" hint="The invite is for this address, so it cannot be changed.">
        <input id="email" name="username" className="input" value={email} autoComplete="username" readOnly />
      </Field>
      <Field label="Choose a password" htmlFor="password" hint={`At least ${PASSWORD_MIN} characters. Three or four words work well.`}>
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
      <SubmitButton pending={form.pending} pendingLabel="Setting up…">
        Create account and join
      </SubmitButton>
    </form>
  );
}
