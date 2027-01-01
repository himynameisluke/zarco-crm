import type { Metadata } from "next";

import { oneParam } from "@/lib/ids";
import { safeNextPath } from "@/lib/safe-next";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { next, email } = await searchParams;
  return (
    <>
      <h1 className="text-lg font-semibold">Sign in</h1>
      <p className="mt-0.5 mb-5 text-ink-3">Zarco&rsquo;s customers, pipeline and email.</p>
      <LoginForm next={safeNextPath(oneParam(next))} email={oneParam(email)?.slice(0, 320)} />
    </>
  );
}
