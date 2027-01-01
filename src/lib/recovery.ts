import "server-only";
import { cookies } from "next/headers";

import { sign, verifySignature } from "@/lib/crypto/secrets";

// A reset link signs the person in, and from then on their session looks like
// any other. This cookie is what says they came through the link, and so may
// choose a password without knowing the old one.

export const RECOVERY_COOKIE = "passwordReset";
const MINUTES = 15;

const PURPOSE = "password-reset";

export async function startRecovery(userId: string): Promise<void> {
  const until = Date.now() + MINUTES * 60 * 1000;
  (await cookies()).set(RECOVERY_COOKIE, `${until}.${sign(PURPOSE, `${userId}.${until}`)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MINUTES * 60,
  });
}

export async function isRecovering(userId: string): Promise<boolean> {
  const [until, signature] = ((await cookies()).get(RECOVERY_COOKIE)?.value ?? "").split(".");
  return Boolean(signature) && Number(until) > Date.now() && verifySignature(PURPOSE, `${userId}.${until}`, signature);
}
