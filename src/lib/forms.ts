import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import { plainAmount } from "@/lib/numbers";

// Shared by every create and edit form, so they all read input the same way.

/**
 * A form's text fields as an object for a zod schema. A field that is not on
 * the page comes back from FormData as null, which zod's optional() refuses:
 * that one detail stopped every deal from saving. Here it is left out instead.
 */
export function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && !key.startsWith("$ACTION")) values[key] = value;
  }
  return values;
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** Optional text: trimmed, and null rather than "" when left empty. Undefined means "not on the form". */
export const textField = (max = 500) =>
  z.preprocess(emptyToNull, z.string().trim().max(max, `Keep this under ${max} characters`).nullish());

export const requiredText = (message: string, max = 200) =>
  z.string({ error: message }).trim().min(1, message).max(max, `Keep this under ${max} characters`);

export const emailField = z.preprocess(
  emptyToNull,
  z.string().trim().toLowerCase().email("That is not an email address").max(320).nullish(),
);

/** An id from a picker, or null for "none". Check it belongs to the workspace before saving it. */
export const idField = z.preprocess(
  (v) => (v === "none" || v === "__none__" ? null : emptyToNull(v)),
  z.string().uuid("Choose one from the list").nullish(),
);

/** A web address as people type one: "acme.co.uk" becomes "https://acme.co.uk". Only http and https. */
export const urlField = z.preprocess(
  (v) => {
    const value = emptyToNull(v);
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, "")}`;
  },
  z
    .string()
    .max(2000)
    .refine((v) => {
      try {
        const url = new URL(v);
        return ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".");
      } catch {
        return false;
      }
    }, "That is not a web address")
    .nullish(),
);

/** "£1,234.50" as 123450 pence. "12,50" is refused: see lib/numbers.ts. */
export const moneyField = z.preprocess(
  emptyToNull,
  z
    .string()
    .transform((text, context) => {
      const number = plainAmount(text);
      if (number !== null && /^\d{1,10}(\.\d{1,2})?$/.test(number)) return Math.round(Number(number) * 100);
      context.addIssue({ code: "custom", message: "Enter an amount, such as 12500 or 12,500.50" });
      return z.NEVER;
    })
    .nullish(),
);

/** A calendar date, YYYY-MM-DD, that exists and is in a sensible century. */
export const dateField = z.preprocess(
  emptyToNull,
  z
    .string()
    .refine((v) => {
      const date = new Date(`${v}T00:00:00Z`);
      return (
        /^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v) &&
        !Number.isNaN(date.getTime()) &&
        date.toISOString().startsWith(v)
      );
    }, "Enter a real date")
    .nullish(),
);

export type FormState = {
  error?: string;
  /** One message per field name, to show beside the field. */
  fieldErrors?: Record<string, string>;
} | null;

/** For a whole form with more than one mistake. True whether it stands above the fields or below them. */
export const CHECK_FIELDS = "Put right what is marked in red, then try again.";

/** What to return from a server action when the schema refuses the input. */
export function formErrors(error: z.ZodError): NonNullable<FormState> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (field !== undefined) fieldErrors[String(field)] ??= issue.message;
  }
  const messages = Object.values(fieldErrors);
  return {
    error: messages.length === 1 ? messages[0] : CHECK_FIELDS,
    fieldErrors,
  };
}

/**
 * Stops one person's save from undoing another's. The edit form sends back the
 * `updatedAt` it loaded (formVersion), and the update only matches a row that
 * still has it. If no row came back, return STALE_ERROR.
 *
 *   .where(and(eq(deals.id, id), unchangedSince(deals.updatedAt, version)))
 */
export function unchangedSince(column: PgColumn, version: string | null | undefined): SQL | undefined {
  if (!version || Number.isNaN(Date.parse(version))) return undefined;
  return sql`date_trunc('milliseconds', ${column}) = ${new Date(version).toISOString()}::timestamptz`;
}

export const formVersion = (updatedAt: Date) => updatedAt.toISOString();

export const STALE_ERROR =
  "Someone else changed this while you had it open. Copy anything you want to keep, then reload the page.";

/** Puts the errors of the workspace's own fields with those of the fixed ones. */
export function joinErrors(main: FormState, custom: Record<string, string> | null): NonNullable<FormState> | null {
  const fieldErrors = { ...main?.fieldErrors, ...custom };
  const messages = Object.values(fieldErrors);
  if (messages.length === 0) return null;
  return { error: messages.length === 1 ? messages[0] : CHECK_FIELDS, fieldErrors };
}
