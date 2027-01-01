import type { Metadata } from "next";

import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot your password" };

export default async function ForgotPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { error } = await searchParams;
  return (
    <>
      <h1 className="text-lg font-semibold">Forgot your password?</h1>
      <p className="mt-0.5 mb-5 text-ink-3">We will email you a link to choose a new one.</p>
      {error ? (
        <p role="alert" className="mb-4 rounded-md bg-crit-bg px-3 py-2 text-[13.5px] text-crit-text">
          That link did not work. It may have run out or been used already, or been opened in a different browser from
          the one you asked in. Ask for a new one here.
        </p>
      ) : null}
      <ForgotForm />
    </>
  );
}
