"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import type { FormState } from "@/lib/forms";
import { deleteIntegration, getIntegration, saveIntegration } from "@/lib/integrations/store";
import { requireRealWorkspaceAdmin, requireWorkspaceAdmin } from "@/lib/workspace/current";

import { isBadKey, searchCompanies } from "./companies-house";
import { FetchProblem } from "./safe-fetch";

/** Tries the key out, and saves it only if Companies House accepts it. */
export async function saveCompaniesHouseKey(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireRealWorkspaceAdmin();
  const typed = formData.get("key");
  const key = typeof typed === "string" ? typed.trim() : "";
  const wrong = (error: string) => ({ error, fieldErrors: { key: error } });
  if (!key) return wrong("Enter the key");
  if (!/^[\x21-\x7e]{16,200}$/.test(key)) return wrong("That does not look like a Companies House key. Copy the whole of it, without spaces.");

  try {
    await searchCompanies(key, "Companies House", 1);
  } catch (error) {
    if (isBadKey(error)) {
      return wrong("Companies House did not accept that key. Check that it is an API key for the live service, and not for the test one.");
    }
    if (error instanceof FetchProblem) return { error: `Nothing was saved. ${error.message}.` };
    throw error;
  }

  await saveIntegration({ workspaceId: workspace.id, provider: "companies_house", config: {}, secret: key, userId: workspace.userId });
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "integration.saved",
    entityType: "integration",
    summary: "Connected Companies House",
  });
  revalidatePath("/settings/integrations");
  return null;
}

export async function removeCompaniesHouseKey(): Promise<{ error?: string } | void> {
  const workspace = await requireWorkspaceAdmin();
  if (!(await getIntegration(workspace.id, "companies_house"))) return;
  await deleteIntegration(workspace.id, "companies_house");
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "integration.removed",
    entityType: "integration",
    summary: "Removed the Companies House key",
  });
  revalidatePath("/settings/integrations");
}
