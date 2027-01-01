import "server-only";
import { createClient } from "@supabase/supabase-js";

// The service role key can do anything to any account, so it is used for one
// thing only: making an account for somebody who holds an invite.

export function canCreateAccounts(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Makes an account with a password, already confirmed: holding the invite is
 * what proves the address. "exists" means there is one for that address.
 */
export async function createAccount(
  email: string,
  password: string,
): Promise<{ userId: string } | { error: "exists" | "weak_password" | "failed" }> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (data.user) return { userId: data.user.id };
  if (error?.code === "email_exists" || error?.code === "user_already_exists") return { error: "exists" };
  if (error?.code === "weak_password") return { error: "weak_password" };
  console.error("could not create an account for an invite", error?.code, error?.message);
  return { error: "failed" };
}
