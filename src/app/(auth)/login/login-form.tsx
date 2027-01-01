"use client";

import { useActionState } from "react";
import Link from "next/link";

import { signIn, type AuthFormState } from "@/app/(auth)/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";

export function LoginForm({ next, email }: { next: string; email?: string }) {
  const [state, action] = useActionState<AuthFormState, FormData>(signIn, null);

  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Email" htmlFor="email">
        <input
          id="email"
          name="email"
          type="email"
          className="input"
          autoComplete="email"
          defaultValue={state?.email ?? email}
          required
          autoFocus={!email}
        />
      </Field>
      <Field label="Password" htmlFor="password">
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          autoComplete="current-password"
          required
          autoFocus={Boolean(email)}
        />
      </Field>
      <FormError>{state?.error}</FormError>
      <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
      <p className="text-center text-[13px] text-ink-3">
        <Link href="/forgot" className="link">
          Forgot your password?
        </Link>
      </p>
      <p className="text-center text-[13px] text-ink-3">
        No account? Ask whoever runs this workspace to send you an invite.
      </p>
    </form>
  );
}
