"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { formErrors, formValues, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { decideQuote, decisionSchema, recordFirstView } from "@/lib/quotes/decide";
import { clientIp, rateLimit } from "@/lib/rate-limit";

import { isOurOwnTeam } from "./viewer";

const TOO_MANY = "Too many tries. Wait a few minutes, then try again.";

/** The client's answer. `shownHash` is of the document their page was drawn from. */
export async function answerQuote(
  token: string,
  shownHash: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(token)) return { error: "This link is not complete. Open it again from the email." };
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  const { ok } = await rateLimit(`quote-answer:${ip}`, { limit: 20, windowSeconds: 600 });
  if (!ok) return { error: TOO_MANY };
  if (await isOurOwnTeam(token)) {
    return { error: "You are signed in to the CRM, so you cannot answer for the client here." };
  }

  const parsed = decisionSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);

  const result = await decideQuote(token, parsed.data, {
    shownHash,
    ip,
    userAgent: requestHeaders.get("user-agent") ?? "",
  });
  // Either way their page is now out of date.
  revalidatePath(`/q/${token}`);
  return result.ok ? null : { error: result.message };
}

/**
 * Called by the browser once the quote is on the screen. Opening the link is
 * not enough: mail scanners fetch every link in an email before it arrives.
 */
export async function recordView(token: string): Promise<void> {
  if (!isUuid(token)) return;
  const { ok } = await rateLimit(`quote-view:${clientIp(await headers())}`, { limit: 60, windowSeconds: 600 });
  if (!ok || (await isOurOwnTeam(token))) return;
  await recordFirstView(token);
}
