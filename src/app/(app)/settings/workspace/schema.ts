import { z } from "zod";

import { requiredText, textField, urlField } from "@/lib/forms";

const text = (max: number) => textField(max).transform((v) => v ?? "");
const wholeNumber = (min: number, max: number, message: string) =>
  z.string({ error: message }).trim().regex(/^\d{1,4}$/, message).transform(Number).refine((n) => n >= min && n <= max, message);

const days = wholeNumber(1, 365, "Enter a number of days from 1 to 365");

export const companyDetailsSchema = z.object({
  name: requiredText("Give the workspace a name", 80),
  legalName: text(200),
  companyNumber: text(20),
  vatNumber: text(20),
  registeredAddress: text(500),
  website: urlField.transform((v) => v ?? ""),
  quoteTerms: text(5000),
  quoteValidDays: days,
  defaultTaxPercent: z
    .string({ error: "Enter a percentage from 0 to 100" })
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage from 0 to 100")
    .transform(Number)
    .refine((n) => n <= 100, "Enter a percentage from 0 to 100"),
  staleDealDays: days,
  renewalNoticeDays: days,
});
