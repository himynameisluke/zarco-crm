"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import {
  companyForEmail,
  findSimilarContacts,
  quickCompany,
  saveContact,
  saveNewContact,
  type SimilarRecord,
} from "@/lib/crm/contacts-save";
import type { EntityOption } from "@/lib/crm/search";
import { enrichInBackground } from "@/lib/enrichment";
import type { FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

async function viewer() {
  await requireUser();
  return requireCurrentWorkspace();
}

export async function createContact(_: FormState, formData: FormData): Promise<FormState> {
  const saved = await saveNewContact(await viewer(), formData);
  if ("problem" in saved) return saved.problem;
  revalidatePath("/contacts");
  redirect(`/contacts/${saved.id}`);
}

export async function updateContact(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const me = await viewer();
  if (!isUuid(id)) return { error: "This contact no longer exists" };
  const saved = await saveContact(me, id, formData);
  if ("problem" in saved) return saved.problem;
  revalidatePath("/contacts");
  revalidatePath(`/contacts/${id}`);
  redirect(`/contacts/${id}`);
}

const typedSchema = z.object({
  firstName: z.string().max(300),
  lastName: z.string().max(300),
  email: z.string().max(400),
  exceptId: z.uuid().optional(),
});

/** While a contact is being typed: who it looks like, and which company the address belongs to. */
export async function checkContact(
  input: z.infer<typeof typedSchema>,
): Promise<{ similar: SimilarRecord[]; company: EntityOption | null }> {
  const me = await viewer();
  const typed = typedSchema.safeParse(input);
  if (!typed.success) return { similar: [], company: null };
  const [similar, company] = await Promise.all([
    findSimilarContacts(me.id, typed.data, typed.data.exceptId),
    companyForEmail(me.id, typed.data.email),
  ]);
  return { similar, company };
}

/** "Create …" in the company picker on the contact form. */
export async function createCompanyFromPicker(name: string, email?: string): Promise<EntityOption> {
  const me = await viewer();
  const typed = z.object({ name: z.string().trim().min(1).max(200), email: z.string().max(400).optional() }).parse({ name, email });
  const company = await quickCompany(me, typed.name, typed.email);
  enrichInBackground(me.id, company.id);
  revalidatePath("/organizations");
  return company;
}
