"use server";

import { revalidatePath } from "next/cache";

import { formValues, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { parseAddresses } from "@/lib/marketing/addresses";
import { getAudiencePerson } from "@/lib/marketing/audience";
import { plural } from "@/lib/marketing/figures";
import { optOut, removeOptOut } from "@/lib/marketing/opt-outs";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

/** Opts out one address or many: whatever is found in the text. */
export async function addOptOuts(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const { emails = "", detail = "" } = formValues(formData);
  const { people, unreadable } = parseAddresses(emails.slice(0, 1_000_000));
  if (people.length === 0) return { error: "There are no email addresses in that" };
  if (unreadable.length > 0) {
    return {
      error: `${plural(unreadable.length, "line has", "lines have")} no address in: ${unreadable.slice(0, 3).map((u) => `“${u}”`).join(", ")}. Put that right, so that nobody is missed.`,
    };
  }
  await optOut({
    workspaceId: workspace.id, userId: workspace.userId, emails: people.map((p) => p.email), detail: detail.trim() || null,
  });
  revalidatePath("/campaigns/opt-outs");
  return null;
}

export async function deleteOptOut(email: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const done = await removeOptOut(workspace.id, String(email), workspace.userId);
  revalidatePath("/campaigns/opt-outs");
  if (!done) return { error: "That address is not on the list any more" };
}

export async function optOutContact(contactId: string): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  const person = isUuid(contactId) ? await getAudiencePerson(workspace.id, contactId) : null;
  if (!person?.email) return { error: "They have no email address" };
  await optOut({ workspaceId: workspace.id, userId: workspace.userId, emails: [person.email], detail: null });
  revalidatePath(`/contacts/${contactId}`);
}
