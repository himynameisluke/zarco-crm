"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { appUrl } from "@/lib/app-url";
import { getSessionUser } from "@/lib/auth";
import { sha256 } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import type { FormState } from "@/lib/forms";
import { disconnectPerson } from "@/lib/oauth/connections";
import { passwordField } from "@/lib/password";
import { clearRateLimit, clientIp, rateLimit } from "@/lib/rate-limit";
import { RECOVERY_COOKIE, isRecovering } from "@/lib/recovery";
import { safeNextPath } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

// Email and password, checked by Supabase Auth. There is no open sign-up: an
// account is made from an invite link (src/app/join/[token]).

const emailField = z.string().trim().toLowerCase().email("Enter a valid email address").max(320);
const credentialsSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Enter your password"),
});

/** `email` comes back with an error so the person does not have to retype it. */
export type AuthFormState = { error: string; email?: string } | null;

const QUARTER_HOUR = 15 * 60;
const HOUR = 60 * 60;

const tooMany = (seconds: number) => {
  const minutes = Math.ceil(seconds / 60);
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

export async function signIn(_: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "");
  const parsed = credentialsSchema.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check your email and password", email };
  }

  // Counted whether or not there is such an account, so the limit gives nothing away.
  const ip = clientIp(await headers());
  const addressKey = `sign-in:${sha256(parsed.data.email)}`;
  const [forAddress, forIp] = await Promise.all([
    rateLimit(addressKey, { limit: 10, windowSeconds: QUARTER_HOUR }),
    rateLimit(`sign-in-ip:${ip}`, { limit: 60, windowSeconds: QUARTER_HOUR }),
  ]);
  const limited = [forAddress, forIp].find((l) => !l.ok);
  if (limited) return { error: tooMany(limited.retryAfter), email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // Supabase says the same for an unknown email and a wrong password. Keep it
    // that way: the difference would tell a stranger who has an account.
    const wrong = error.code === "invalid_credentials" || error.status === 400;
    return {
      error: wrong ? "That email and password don't match." : "Sign-in is not working. Try again in a minute.",
      email,
    };
  }

  await clearRateLimit(addressKey);
  revalidatePath("/", "layout");
  redirect(safeNextPath(formData.get("next")));
}

/** Signs out of this browser. Other devices stay signed in. */
export async function signOut() {
  await signOutAndReturn("/login");
}

/** Signs out, then opens `next`, such as an invite that is for somebody else. */
export async function signOutAndReturn(next: string) {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  revalidatePath("/", "layout");
  redirect(safeNextPath(next));
}

export type ForgotState = { error?: string; email?: string; sent?: boolean } | null;

/** Emails a link that lets somebody choose a new password. */
export async function sendResetLink(_: ForgotState, formData: FormData): Promise<ForgotState> {
  const typed = String(formData.get("email") ?? "");
  const email = emailField.safeParse(typed);
  if (!email.success) return { error: email.error.issues[0]?.message, email: typed };

  const [forAddress, forIp] = await Promise.all([
    rateLimit(`reset:${sha256(email.data)}`, { limit: 4, windowSeconds: HOUR }),
    rateLimit(`reset-ip:${clientIp(await headers())}`, { limit: 20, windowSeconds: HOUR }),
  ]);
  const limited = [forAddress, forIp].find((l) => !l.ok);
  if (limited) return { error: tooMany(limited.retryAfter), email: typed };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.data, {
    redirectTo: appUrl("/auth/callback?next=/reset"),
  });
  // Some of Supabase's errors only happen for accounts that exist, so the person
  // is told the same thing either way.
  if (error) console.error("could not send a password reset", error.code, error.message);
  return { sent: true, email: email.data };
}

/** Sets a new password for somebody who came in through a reset link. */
export async function resetPassword(_: FormState, formData: FormData): Promise<FormState> {
  const password = passwordField.safeParse(formData.get("password"));
  if (!password.success) return { error: password.error.issues[0]?.message };

  const user = await getSessionUser();
  if (!user || !(await isRecovering(user.id))) {
    return { error: "This reset has run out. Ask for a new link." };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error) return { error: passwordProblem(error.code) };

  (await cookies()).delete(RECOVERY_COOKIE);
  await endOtherAccess(user.id);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Changes the password of somebody signed in, who has to know the old one. */
export async function changePassword(_: FormState, formData: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user?.email) redirect("/login");

  const current = String(formData.get("current") ?? "");
  if (!current) return { fieldErrors: { current: "Enter your current password" }, error: "Enter your current password" };
  const password = passwordField.safeParse(formData.get("password"));
  if (!password.success) {
    const message = password.error.issues[0]?.message ?? "Choose another password";
    return { error: message, fieldErrors: { password: message } };
  }

  const limit = await rateLimit(`change-password:${user.id}`, { limit: 10, windowSeconds: QUARTER_HOUR });
  if (!limit.ok) return { error: tooMany(limit.retryAfter) };

  const supabase = await createClient();
  const { error: wrong } = await supabase.auth.signInWithPassword({ email: user.email, password: current });
  if (wrong) {
    const message = "That is not your current password";
    return { error: message, fieldErrors: { current: message } };
  }
  const { error } = await supabase.auth.updateUser({ password: password.data, current_password: current });
  if (error) {
    const message = passwordProblem(error.code);
    return { error: message, fieldErrors: { password: message } };
  }
  await endOtherAccess(user.id);
  return null;
}

function passwordProblem(code: string | undefined): string {
  if (code === "same_password") return "That is the password you have now. Choose a different one.";
  if (code === "weak_password") return "That password is too easy to guess. Choose another.";
  return "The password could not be changed. Try again in a minute.";
}

/**
 * After a new password: signs out every other device and ends every AI
 * connection. If somebody had got in, this is what puts them out.
 */
async function endOtherAccess(userId: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) console.error("could not sign out other devices", error.code, error.message);
  await db.transaction((tx) => disconnectPerson(tx, { userId }));
}
