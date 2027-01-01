"use client";

import { useActionState } from "react";
import Link from "next/link";

import { sendResetLink, type ForgotState } from "@/app/(auth)/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";

export function ForgotForm() {
  const [state, action] = useActionState<ForgotState, FormData>(sendResetLink, null);

  if (state?.sent) {
    return (
      <div className="grid gap-3" role="status">
        <p>
          If there is an account for <strong className="[overflow-wrap:anywhere]">{state.email}</strong>, a link is on
          its way. Open it in this browser.
        </p>
        <p className="text-[13px] text-ink-3">
          Nothing after a few minutes? Look in your junk mail, or check the address with whoever invited you.
        </p>
        <Link href="/login" className="link text-[13px]">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-4">
      <Field label="Email" htmlFor="email">
        <input
          id="email"
          name="email"
          type="email"
          className="input"
          autoComplete="email"
          defaultValue={state?.email}
          required
          autoFocus
        />
      </Field>
      <FormError>{state?.error}</FormError>
      <SubmitButton pendingLabel="Sending…">Send me a link</SubmitButton>
      <p className="text-center text-[13px]">
        <Link href="/login" className="link">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
