"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { contactName } from "@/lib/crm/names";
import { formErrors, formValues, requiredText, emailField, textField, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { readQuoteForm } from "@/lib/quotes/input";
import { getQuote } from "@/lib/quotes/queries";
import { emailQuote } from "@/lib/quotes/send";
import {
  copyQuote,
  createQuote,
  deleteQuote,
  markQuoteSent,
  updateQuote,
  withdrawQuote,
  type Actor,
  type Refusal,
} from "@/lib/quotes/writes";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

async function currentActor(): Promise<Actor> {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  return { workspaceId: workspace.id, userId: user.id, via: "web" };
}

const GONE = { error: "This quote has been deleted." };

const refusalState = ({ error, field }: Refusal): NonNullable<FormState> => ({
  error,
  fieldErrors: field ? { [field]: error } : undefined,
});

/** Every page that shows this quote or a figure made from it. */
function refreshQuote(quote: { id: string; dealId: string; publicToken: string }) {
  revalidatePath("/quotes");
  revalidatePath(`/quotes/${quote.id}`);
  revalidatePath(`/deals/${quote.dealId}`);
  revalidatePath(`/q/${quote.publicToken}`);
}

export async function saveNewQuote(_: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  const form = readQuoteForm(formValues(formData));
  if (form.errors) return form.errors;
  const result = await createQuote(actor, form.values);
  if ("error" in result) return refusalState(result);
  refreshQuote(result.quote);
  redirect(`/quotes/${result.quote.id}`);
}

export async function saveQuote(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  if (!isUuid(id)) return GONE;
  const values = formValues(formData);
  const form = readQuoteForm(values);
  if (form.errors) return form.errors;
  const result = await updateQuote(actor, id, form.values, values.version);
  if ("error" in result) return refusalState(result);
  refreshQuote(result.quote);
  redirect(`/quotes/${id}`);
}

const sendSchema = z.object({
  toName: textField(200),
  toEmail: emailField.refine((v) => Boolean(v), "Enter the client's email address"),
  subject: requiredText("Enter a subject", 200),
  message: requiredText("Write a message to go with the quote", 5000),
});

export async function sendQuoteByEmail(id: string, _: FormState, formData: FormData): Promise<FormState> {
  const actor = await currentActor();
  const parsed = sendSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const found = isUuid(id) ? await getQuote(actor.workspaceId, id) : null;
  if (!found) return GONE;
  const { toName, subject, message } = parsed.data;
  const toEmail = parsed.data.toEmail as string;
  const isTheContact = found.contact?.email?.toLowerCase() === toEmail;
  const result = await emailQuote(actor, id, {
    toName: toName ?? null,
    toEmail,
    contactId: isTheContact ? (found.contact?.id ?? null) : null,
    subject,
    message,
  });
  if ("error" in result) return { error: result.error };
  refreshQuote(result.quote);
  // The button that opened this form goes once the quote is sent, so the page says it.
  if (result.unsure) redirect(`/quotes/${id}?sent=unsure`);
  return null;
}

/** Runs something that either works or says why not, and refreshes the pages it shows on. */
async function change(
  id: string,
  run: (actor: Actor) => ReturnType<typeof withdrawQuote>,
): Promise<{ error?: string; quoteId?: string }> {
  const actor = await currentActor();
  if (!isUuid(id)) return GONE;
  const result = await run(actor);
  if ("error" in result) return { error: result.error };
  refreshQuote(result.quote);
  return { quoteId: result.quote.id };
}

export async function markSent(id: string): Promise<{ error?: string }> {
  return change(id, async (actor) => {
    const found = await getQuote(actor.workspaceId, id);
    const contact = found?.contact?.id ? found.contact : null;
    return markQuoteSent(actor, id, {
      name: contact ? contactName(contact) : null,
      email: contact?.email ?? null,
    });
  });
}

export async function withdraw(id: string): Promise<{ error?: string }> {
  return change(id, (actor) => withdrawQuote(actor, id));
}

export async function remove(id: string): Promise<{ error?: string }> {
  const result = await change(id, (actor) => deleteQuote(actor, id));
  if (result.error) return result;
  redirect("/quotes");
}

/** Opens the new draft for editing. */
export async function revise(id: string): Promise<{ error?: string }> {
  const result = await change(id, (actor) => copyQuote(actor, id, "revision"));
  if (result.error) return result;
  redirect(`/quotes/${result.quoteId}/edit`);
}

export async function duplicate(id: string): Promise<{ error?: string }> {
  const result = await change(id, (actor) => copyQuote(actor, id, "duplicate"));
  if (result.error) return result;
  redirect(`/quotes/${result.quoteId}/edit`);
}
