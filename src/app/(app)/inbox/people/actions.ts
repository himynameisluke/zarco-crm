"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { suggestedContacts } from "@/lib/db/schema";
import { findPastMail } from "@/lib/email/past-mail";
import { addPeopleAsGuessed, addPerson, guessCompanies, setIgnored, suggestedTo } from "@/lib/email/people";
import { formErrors, formValues, idField, requiredText, textField, type FormState } from "@/lib/forms";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

const idList = z.array(z.uuid()).min(1).max(200);

const refresh = () => revalidatePath("/inbox", "layout");

/** Looks for somebody's earlier mail with new contacts once the page has gone back, as it can take a while. */
function fetchPastMailLater(who: { workspaceId: string; userId: string }, contactIds: string[]) {
  after(async () => {
    const deadline = Date.now() + 45_000;
    for (const id of contactIds) {
      if (Date.now() < deadline) await findPastMail(who, id, deadline);
    }
  });
}

const personSchema = z.object({
  firstName: requiredText("Enter a first name", 100),
  lastName: textField(100),
  organizationId: idField,
  newCompany: textField(200),
});

/** Adds one suggested person, with whatever was corrected in the window. */
export async function addSuggestion(suggestionId: string, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  const parsed = personSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { firstName, lastName, organizationId, newCompany } = parsed.data;
  if (!z.uuid().safeParse(suggestionId).success) return { error: "That suggestion is no longer there." };
  const [suggestion] = await db
    .select({ email: suggestedContacts.email })
    .from(suggestedContacts)
    .where(and(eq(suggestedContacts.id, suggestionId), suggestedTo(who)));
  if (!suggestion) return { error: "That suggestion is no longer there." };
  if (organizationId && !(await entityInWorkspace("organization", organizationId, workspace.id))) {
    return { error: "That company no longer exists.", fieldErrors: { organizationId: "Choose another company" } };
  }
  const { email } = suggestion;
  const guess = (await guessCompanies(workspace.id, [email])).get(email) ?? null;
  const company = organizationId
    ? { id: organizationId, name: "" }
    : newCompany && guess && "domain" in guess
      ? { ...guess, name: newCompany }
      : null;
  const { contactId } = await addPerson(who, { email, firstName, lastName: lastName ?? null, company });
  if (formData.get("pastMail") === "on") fetchPastMailLater(who, [contactId]);
  refresh();
  return null;
}

/** Adds several people at once, with the names and companies shown in the list. */
export async function addSuggestions(ids: string[]): Promise<{ error?: string; added?: number }> {
  const workspace = await requireCurrentWorkspace();
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  const parsed = idList.safeParse(ids);
  if (!parsed.success) return { error: "Choose between 1 and 200 people." };
  const people = await db
    .select({ email: suggestedContacts.email, name: suggestedContacts.name })
    .from(suggestedContacts)
    .where(
      and(
        suggestedTo(who),
        inArray(suggestedContacts.id, parsed.data),
        eq(suggestedContacts.status, "pending"),
      ),
    );
  const contactIds = await addPeopleAsGuessed(who, people);
  fetchPastMailLater(who, contactIds);
  refresh();
  return { added: contactIds.length };
}

export async function ignoreSuggestions(ids: string[], ignored: boolean): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  const parsed = idList.safeParse(ids);
  if (!parsed.success) return { error: "Choose between 1 and 200 people." };
  await setIgnored({ workspaceId: workspace.id, userId: workspace.userId }, parsed.data, ignored);
  refresh();
  return {};
}

/** Looks for a contact's earlier mail in the asker's own mailbox, while they wait. */
export async function fetchPastMail(contactId: string): Promise<{ found: number } | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  if (!z.uuid().safeParse(contactId).success) return { error: "That contact no longer exists." };
  const result = await findPastMail({ workspaceId: workspace.id, userId: workspace.userId }, contactId, Date.now() + 45_000);
  if ("found" in result && result.found > 0) revalidatePath("/", "layout");
  return result;
}
