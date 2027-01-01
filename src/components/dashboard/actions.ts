"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";

/** Puts the getting-started list away for good, in this browser. */
export async function hideGettingStarted() {
  await requireUser();
  (await cookies()).set("hide_getting_started", "1", {
    maxAge: 365 * 24 * 60 * 60,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/");
}
