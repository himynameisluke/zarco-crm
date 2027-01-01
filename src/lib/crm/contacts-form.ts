import { z } from "zod";

import { emailField, idField, textField, urlField } from "@/lib/forms";

import { LEAD_SOURCES, LIFECYCLE_STAGES, normaliseTags, type LeadSource, type LifecycleStage } from "./vocabulary";

// What the contact form may send. Fields under "More details" are optional
// here too: undefined means the form did not have it, so leave it alone.

const values = <V extends string>(terms: ReadonlyArray<{ value: V }>) => terms.map((t) => t.value) as [V, ...V[]];

export const sourceField = z.preprocess(
  (v) => (v === "" ? null : v),
  z.enum(values<LeadSource>(LEAD_SOURCES), { error: "Choose one from the list" }).nullish(),
);
export const tagsField = z.string().max(2000).transform(normaliseTags).optional();

export const contactSchema = z
  .object({
    firstName: textField(200),
    lastName: textField(200),
    email: emailField,
    phone: textField(50),
    title: textField(200),
    organizationId: idField,
    lifecycleStage: z.enum(values<LifecycleStage>(LIFECYCLE_STAGES), { error: "Choose one from the list" }).optional(),
    ownerId: idField,
    leadSource: sourceField,
    linkedinUrl: urlField,
    location: textField(200),
    tags: tagsField,
    notes: textField(20_000),
  })
  .refine((c) => c.firstName || c.lastName || c.email, {
    message: "Give a name or an email address",
    path: ["firstName"],
  });

export type ContactInput = z.infer<typeof contactSchema>;
