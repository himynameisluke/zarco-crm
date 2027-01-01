import { z } from "zod";

import { LEAD_SOURCES } from "@/lib/crm/vocabulary";
import { dateField, idField, moneyField, requiredText, textField } from "@/lib/forms";

export const DEAL_TYPES = ["engagement", "sale", "project", "retainer"] as const;
export const DEAL_STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"] as const;

export type DealType = (typeof DEAL_TYPES)[number];
export type DealStage = (typeof DEAL_STAGES)[number];

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  lead: "Lead",
  qualified: "Qualified",
  proposal: "Proposal",
  negotiation: "Negotiation",
  won: "Won",
  lost: "Lost",
};

export const DEAL_TYPE_LABELS: Record<DealType, string> = {
  engagement: "Engagement",
  sale: "Sale",
  project: "Project",
  retainer: "Retainer",
};

export const CURRENCIES = ["GBP", "EUR", "USD"] as const;

/** A whole number of per cent, 0 to 100, or nothing for "use the stage's". */
export const probabilityField = z.preprocess(
  (v) => (typeof v === "string" && v.trim().replace(/%$/, "") === "" ? null : typeof v === "string" ? v.replace(/%$/, "").trim() : v),
  z
    .string()
    .regex(/^(100|\d{1,2})$/, "Enter a whole number from 0 to 100")
    .transform(Number)
    .nullish(),
);

export const dealSchema = z.object({
  name: requiredText("Give the deal a name"),
  stage: z.enum(DEAL_STAGES, { error: "Choose a stage" }),
  type: z.enum(DEAL_TYPES, { error: "Choose a type" }).optional(),
  value: moneyField,
  currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency").optional(),
  closeDate: dateField,
  lostChoice: textField(40),
  lostDetail: textField(1900),
  organizationId: idField,
  primaryContactId: idField,
  ownerId: idField,
  leadSource: z.preprocess(
    (v) => v || null,
    z.enum(LEAD_SOURCES.map((s) => s.value)).nullable(),
  ),
  nextStep: textField(300),
  nextStepDate: dateField,
  probability: probabilityField,
  description: textField(10_000),
  tags: textField(1000),
});
