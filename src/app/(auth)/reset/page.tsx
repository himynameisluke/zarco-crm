import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { isRecovering } from "@/lib/recovery";

import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

/** Where a reset link ends up, by way of /auth/callback. */
export default async function ResetPage() {
  const user = await getSessionUser();
  if (!user || !(await isRecovering(user.id))) redirect("/forgot?error=link");
  return (
    <>
      <h1 className="text-lg font-semibold">Choose a new password</h1>
      <p className="mt-0.5 mb-5 text-ink-3">
        For {user.email}. This signs out your other devices and ends your AI connections.
      </p>
      <ResetForm email={user.email ?? ""} />
    </>
  );
}
