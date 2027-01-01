"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import type { SimilarRecord } from "@/lib/crm/contacts-save";
import { findSimilarCompanies, saveCompany, saveNewCompany } from "@/lib/crm/organizations-save";
import { enrichInBackground } from "@/lib/enrichment";
import type { FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

async function viewer() {
  await requireUser();
  return requireCurrentWorkspace();
}

export async function createCompany(_: FormState, formData: FormData): Promise<FormState> {
  const me = await viewer();
  const saved = await saveNewCompany(me, formData);
  if ("problem" in saved) return saved.problem;
  enrichInBackground(me.id, saved.id);
  revalidatePath("/organizations");
  redirect(`/organizations/${saved.id}`);
}

export async function updateCompany(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const me = await viewer();
  if (!isUuid(id)) return { error: "This company no longer exists" };
  const saved = await saveCompany(me, id, formData);
  if ("problem" in saved) return saved.problem;
  revalidatePath("/organizations");
  revalidatePath(`/organizations/${id}`);
  redirect(`/organizations/${id}`);
}

const typedSchema = z.object({ name: z.string().max(300), domain: z.string().max(400), exceptId: z.uuid().optional() });

/** While a company is being typed: which ones it looks like. */
export async function checkCompany(input: z.infer<typeof typedSchema>): Promise<SimilarRecord[]> {
  const me = await viewer();
  const typed = typedSchema.safeParse(input);
  return typed.success ? findSimilarCompanies(me.id, typed.data, typed.data.exceptId) : [];
}
