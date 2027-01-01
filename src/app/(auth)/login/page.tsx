import type { Metadata } from "next";

import { safeNextPath } from "@/lib/safe-next";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { next, error } = await searchParams;
  return (
    <>
      <h1 className="text-lg font-semibold">Sign in</h1>
      <p className="mt-0.5 mb-5 text-ink-3">Zarco&rsquo;s customers, pipeline and email.</p>
      {error ? (
        <p role="alert" className="mb-4 rounded-md bg-crit-bg px-3 py-2 text-crit-text">
          That link has expired or was already used. Sign in below.
        </p>
      ) : null}
      <LoginForm next={safeNextPath(next)} />
    </>
  );
}
