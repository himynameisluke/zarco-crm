"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import type { FormState } from "@/lib/forms";
import { passwordField } from "@/lib/password";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createAccount } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { CURRENT_WORKSPACE_COOKIE, workspaceCookie } from "@/lib/workspace/current";
import { acceptInvite, findInvite } from "@/lib/workspace/invites";

const NO_LONGER_GOOD = "This invite cannot be used any more. Reload the page to see why.";

async function enterWorkspace(workspaceId: string): Promise<never> {
  (await cookies()).set(CURRENT_WORKSPACE_COOKIE, workspaceId, workspaceCookie);
  revalidatePath("/", "layout");
  redirect("/");
}

/** For somebody signed in with the address that was invited. */
export async function joinTeam(token: string): Promise<FormState> {
  const user = await getSessionUser();
  const invite = await findInvite(token);
  const joined = invite && user?.email ? await acceptInvite(invite.id, { id: user.id, email: user.email }) : null;
  if (!joined) return { error: NO_LONGER_GOOD };
  return enterWorkspace(joined.workspaceId);
}

/** For somebody new: makes their account, lets them in and signs them in. */
export async function createAccountAndJoin(token: string, _: FormState, formData: FormData): Promise<FormState> {
  const limit = await rateLimit(`join:${clientIp(await headers())}`, { limit: 20, windowSeconds: 15 * 60 });
  if (!limit.ok) return { error: "Too many attempts. Try again in a few minutes." };

  const password = passwordField.safeParse(formData.get("password"));
  if (!password.success) return { error: password.error.issues[0]?.message };

  const invite = await findInvite(token);
  if (invite?.state !== "pending") return { error: NO_LONGER_GOOD };

  const account = await createAccount(invite.email, password.data);
  if ("error" in account) {
    return {
      error: {
        exists: "There is already an account for this address. Reload the page and sign in.",
        weak_password: "That password is too easy to guess. Choose another.",
        failed: "Your account could not be made. Try again in a minute, and tell whoever invited you if it keeps happening.",
      }[account.error],
    };
  }

  const joined = await acceptInvite(invite.id, { id: account.userId, email: invite.email });
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: invite.email, password: password.data });
  if (error) redirect("/login");
  // Cancelled while they were choosing a password: /welcome explains.
  if (!joined) redirect("/welcome");
  return enterWorkspace(joined.workspaceId);
}
