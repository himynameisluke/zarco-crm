"use server";

import { revalidatePath } from "next/cache";

import { JOB_FAILED } from "@/lib/jobs/health";
import { JOBS } from "@/lib/jobs/registry";
import { runJobNow } from "@/lib/jobs/runner";
import { requireRealWorkspaceAdmin } from "@/lib/workspace/current";

export async function runJobFromSettings(name: string): Promise<{ error?: string }> {
  await requireRealWorkspaceAdmin();
  if (!JOBS.some((j) => j.name === name)) return { error: "There is no such job." };
  const outcome = await runJobNow(name);
  revalidatePath("/settings/history");
  if (outcome.status === "skipped") return { error: "It is already running." };
  return outcome.status === "failed" ? { error: JOB_FAILED } : {};
}
