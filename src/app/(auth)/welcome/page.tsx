import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { signOut } from "@/app/(auth)/actions";
import { SubmitButton } from "@/components/kit/form";
import { requireUser } from "@/lib/auth";
import { createFirstWorkspace, isFirstRun } from "@/lib/workspace/first-run";
import { getCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Welcome" };

/**
 * Where a signed-in person with no workspace ends up. On a new installation
 * they can create the first one; after that, only an invite lets anyone in.
 */
export default async function WelcomePage() {
  const user = await requireUser();
  if (await getCurrentWorkspace()) redirect("/");

  if (await isFirstRun()) {
    return (
      <form action={createFirstWorkspace} className="grid gap-4">
        <div>
          <h1 className="text-lg font-semibold">Set up the CRM</h1>
          <p className="mt-0.5 text-ink-3">
            You are the first one here. Name the workspace, then invite the others from Settings.
          </p>
        </div>
        <input
          name="name"
          className="input"
          aria-label="Workspace name"
          defaultValue="Zarco"
          maxLength={80}
          required
        />
        <SubmitButton pendingLabel="Creating…">Create workspace</SubmitButton>
      </form>
    );
  }

  return (
    <form action={signOut} className="grid gap-4">
      <div>
        <h1 className="text-lg font-semibold">You are not in this workspace yet</h1>
        <p className="mt-0.5 text-ink-3">
          You are signed in as {user.email}, but nobody has let this account in. Ask an owner to
          invite you from Settings, then open the link they send.
        </p>
      </div>
      <SubmitButton tone="plain" pendingLabel="Signing out…">
        Sign out
      </SubmitButton>
    </form>
  );
}
