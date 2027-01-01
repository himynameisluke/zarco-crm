import { z } from "zod";

import { businessDateString } from "@/lib/dates/business";
import { dateField, idField, textField, type FormState } from "@/lib/forms";
import { plainAmount, plainNumber, readPercent } from "@/lib/numbers";

import { quoteTotals } from "./totals";

// What the quote form sends and how it is read. Pure: the form uses the same
// readers to work out totals as you type.

export const MAX_LINES = 200;
export const MAX_DESCRIPTION = 2000;
const MAX_QUANTITY = 100_000;
/** £10 million. */
export const MAX_UNIT_PRICE_PENCE = 1_000_000_000;
/** £1 billion. Far under what a whole number of pence can hold exactly. */
const MAX_SUBTOTAL_PENCE = 100_000_000_000;

/** A line as typed. */
export type LineDraft = { description: string; quantity: string; unitPrice: string };
export type LineErrors = Partial<Record<keyof LineDraft, string>>;

/** A line that can be saved. */
export type QuoteLine = { description: string; quantity: number; unitPricePence: number };

/** "2.5" as 2.5. Null if it is not a quantity we can store. */
export function readQuantity(text: string): number | null {
  const value = plainNumber(text);
  if (value === null || !/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const quantity = Number(value);
  return quantity <= MAX_QUANTITY ? quantity : null;
}

/** "£1,200.50" as 120050 pence. Null if it is not an amount. */
export function readPricePence(text: string): number | null {
  const value = plainAmount(text);
  if (value === null || !/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const pence = Math.round(Number(value) * 100);
  return pence <= MAX_UNIT_PRICE_PENCE ? pence : null;
}

/** A line nobody has written anything on. Its quantity starts at 1, so that does not count. */
export const isBlankLine = (line: LineDraft) => !line.description.trim() && !line.unitPrice.trim();

export function readLine(draft: LineDraft): { line: QuoteLine; errors?: undefined } | { line?: undefined; errors: LineErrors } {
  const description = draft.description.trim();
  const quantity = readQuantity(draft.quantity);
  const unitPricePence = readPricePence(draft.unitPrice);
  const errors: LineErrors = {};
  if (!description) errors.description = "Say what this price is for";
  else if (description.length > MAX_DESCRIPTION) {
    errors.description = `Keep this under ${MAX_DESCRIPTION.toLocaleString("en-GB")} characters`;
  }
  if (quantity === null) {
    errors.quantity = /\.\d{3,}$/.test(plainNumber(draft.quantity) ?? "") ? "At most 2 decimals" : "Enter a number, such as 1.5, up to 100,000";
  }
  if (unitPricePence === null) {
    errors.unitPrice = draft.unitPrice.trim() ? "Enter an amount, such as 1200 or 1,200.50" : "Enter a price, or 0 if it is free";
  }
  if (description && quantity !== null && unitPricePence !== null && !errors.description) {
    return { line: { description, quantity, unitPricePence } };
  }
  return { errors };
}

const lineDrafts = z
  .array(z.object({ description: z.string(), quantity: z.string(), unitPrice: z.string() }))
  .max(MAX_LINES);

/**
 * Reads the form's lines. Blank ones are left out. Anything half filled in is
 * an error on that line, under "lines.<position>.<field>": dropping a priced
 * line would quietly change what the client is asked to pay.
 */
export function readLines(json: unknown): { lines: QuoteLine[]; errors: Record<string, string> } {
  let drafts: LineDraft[];
  try {
    drafts = lineDrafts.parse(JSON.parse(String(json)));
  } catch {
    return { lines: [], errors: { lines: `Add between 1 and ${MAX_LINES} lines` } };
  }
  const lines: QuoteLine[] = [];
  const errors: Record<string, string> = {};
  drafts.forEach((draft, i) => {
    if (isBlankLine(draft)) return;
    const read = readLine(draft);
    if (read.errors) {
      for (const [field, message] of Object.entries(read.errors)) errors[`lines.${i}.${field}`] = message;
    } else {
      lines.push(read.line);
    }
  });
  if (lines.length === 0 && Object.keys(errors).length === 0) errors.lines = "Add at least one line";
  return { lines, errors };
}

/** What is wrong with the lines as a whole, if anything. */
export function linesProblem(lines: QuoteLine[]): string | null {
  if (lines.length === 0) return "Add at least one line";
  if (quoteTotals(lines, 0).subtotalPence > MAX_SUBTOTAL_PENCE) return "A quote can be for at most £1 billion";
  return null;
}

/** "20" per cent as 0.2. */
const vatPercentField = z
  .string()
  .refine((v) => readPercent(v) !== null, "Enter a percentage from 0 to 100, such as 17.5")
  .transform((v) => Math.round(readPercent(v)! * 100) / 10_000);

const requiredId = (message: string) => z.string({ error: message }).uuid(message);

const quoteFormSchema = z.object({
  organizationId: requiredId("Choose a company"),
  dealId: requiredId("Choose a deal"),
  contactId: idField,
  currency: z.string().regex(/^[A-Z]{3}$/).catch("GBP"),
  vat: z.enum(["charge", "none"]),
  vatPercent: z.string().optional(),
  validUntil: dateField.refine((v) => !v || v >= businessDateString(), "That day has passed"),
  notes: textField(5000),
  terms: textField(10_000),
});

/** Everything about a quote that somebody chooses. */
export type QuoteValues = {
  organizationId: string;
  dealId: string;
  contactId: string | null;
  currency: string;
  taxRate: number;
  validUntil: string | null;
  notes: string | null;
  terms: string | null;
  lines: QuoteLine[];
};

/** Reads the whole form, reporting every mistake at once. */
export function readQuoteForm(
  values: Record<string, string>,
): { values: QuoteValues; errors?: undefined } | { values?: undefined; errors: NonNullable<FormState> } {
  const fields = quoteFormSchema.safeParse(values);
  const { lines, errors: fieldErrors } = readLines(values.lines);

  const charged = values.vat !== "none";
  const vat = vatPercentField.safeParse(values.vatPercent ?? "");
  if (charged && !vat.success) fieldErrors.vatPercent = vat.error.issues[0].message;
  for (const issue of fields.error?.issues ?? []) fieldErrors[String(issue.path[0])] ??= issue.message;
  if (Object.keys(fieldErrors).length === 0) {
    const problem = linesProblem(lines);
    if (problem) fieldErrors.lines = problem;
  }

  if (!fields.success || Object.keys(fieldErrors).length > 0) {
    return { errors: { error: "Put right what is marked in red, then save again.", fieldErrors } };
  }
  const { organizationId, dealId, contactId, currency, validUntil, notes, terms } = fields.data;
  return {
    values: {
      organizationId,
      dealId,
      contactId: contactId ?? null,
      currency,
      taxRate: charged && vat.success ? vat.data : 0,
      validUntil: validUntil ?? null,
      notes: notes ?? null,
      terms: terms ?? null,
      lines,
    },
  };
}
