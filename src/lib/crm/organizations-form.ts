import { z } from "zod";

import { idField, moneyField, requiredText, textField, urlField } from "@/lib/forms";
import { plainNumber } from "@/lib/numbers";

import { sourceField, tagsField } from "./contacts-form";
import { ownDomain, toDomain } from "./organizations-names";
import { COMPANY_KINDS, type CompanyKind } from "./vocabulary";

// What the company form may send. Undefined means the form did not have it.

/** People paste a whole web address or an email address. Keep the domain out of it. */
export const domainField = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .max(300)
    .transform((v, context) => {
      const domain = toDomain(v);
      if (!domain) context.addIssue({ code: "custom", message: "That is not a domain. It looks like acme.co.uk" });
      else if (!ownDomain(domain)) {
        context.addIssue({ code: "custom", message: `Anyone can use ${domain}, so it cannot be this company's domain` });
      }
      return domain;
    })
    .nullish(),
);

const employeesField = z.preprocess(
  (v) => (typeof v === "string" ? (v.trim() ? (plainNumber(v) ?? v) : null) : v),
  z
    .string()
    .regex(/^\d{1,8}$/, "Enter a whole number, such as 250")
    .transform(Number)
    .nullish(),
);

export const companySchema = z.object({
  name: requiredText("Give the company a name"),
  kind: z
    .enum(COMPANY_KINDS.map((k) => k.value) as [CompanyKind, ...CompanyKind[]], { error: "Choose one from the list" })
    .optional(),
  domain: domainField,
  ownerId: idField,
  phone: textField(50),
  industry: textField(200),
  website: urlField,
  parentId: idField,
  employeeCount: employeesField,
  annualRevenuePence: moneyField,
  companyNumber: textField(50),
  linkedinUrl: urlField,
  addressLine: textField(300),
  city: textField(100),
  postcode: textField(20),
  country: textField(100),
  leadSource: sourceField,
  tags: tagsField,
  description: textField(5000),
  notes: textField(20_000),
});

export type CompanyInput = z.infer<typeof companySchema>;
