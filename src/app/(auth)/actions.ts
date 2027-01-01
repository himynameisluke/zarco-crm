"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { safeNextPath } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

// Email and password, checked by Supabase Auth. There is no open sign-up: an
// account is created from an invite link (src/app/(auth)/join/[token]).

const credentialsSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

/** `email` comes back with an error so the person does not have to retype it. */
export type AuthFormState = { error: string; email?: string } | null;

export async function signIn(_: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "");
  const parsed = credentialsSchema.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check your email and password", email };
  }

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

  revalidatePath("/", "layout");
  redirect(safeNextPath(formData.get("next")));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}
