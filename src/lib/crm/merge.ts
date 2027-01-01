import type { contacts, organizations } from "@/lib/db/schema";

import { customValues, type CustomField, type CustomValues } from "./custom-fields-values";

// Merging two records: which values can be chosen, and what the result is. Pure.
// The record that stays is "a" and the one that goes is "b".

export type ContactRecord = typeof contacts.$inferSelect;
export type CompanyRecord = typeof organizations.$inferSelect;

export type Choice = "a" | "b" | "both";
export type Choices = Record<string, Choice>;

export type MergeField<Row> = {
  key: string;
  label: string;
  /** More than one when they only make sense together: a first name goes with its last name. */
  columns: readonly (keyof Row & string)[];
  /** A starting value nobody chose, so the other record's wins unless told otherwise. */
  weak?: string;
  /** Long text can be kept from both. */
  canKeepBoth?: boolean;
};

export const CONTACT_MERGE_FIELDS: readonly MergeField<ContactRecord>[] = [
  { key: "name", label: "Name", columns: ["firstName", "lastName"] },
  { key: "email", label: "Email", columns: ["email"] },
  { key: "phone", label: "Phone", columns: ["phone"] },
  { key: "title", label: "Job title", columns: ["title"] },
  { key: "company", label: "Company", columns: ["organizationId"] },
  { key: "stage", label: "Stage", columns: ["lifecycleStage"], weak: "lead" },
  { key: "owner", label: "Owner", columns: ["ownerId"] },
  { key: "source", label: "Source", columns: ["leadSource"] },
  { key: "location", label: "Location", columns: ["location"] },
  { key: "linkedin", label: "LinkedIn", columns: ["linkedinUrl"] },
  { key: "notes", label: "Notes", columns: ["notes"], canKeepBoth: true },
];

export const COMPANY_MERGE_FIELDS: readonly MergeField<CompanyRecord>[] = [
  { key: "name", label: "Name", columns: ["name"] },
  { key: "kind", label: "Kind", columns: ["kind"], weak: "prospect" },
  { key: "domain", label: "Email domain", columns: ["domain"] },
  { key: "website", label: "Website", columns: ["website"] },
  { key: "phone", label: "Phone", columns: ["phone"] },
  { key: "industry", label: "Industry", columns: ["industry"] },
  { key: "employees", label: "Employees", columns: ["employeeCount"] },
  { key: "revenue", label: "Annual revenue", columns: ["annualRevenuePence"] },
  { key: "number", label: "Company number", columns: ["companyNumber"] },
  { key: "address", label: "Address", columns: ["addressLine", "city", "postcode", "country"] },
  { key: "linkedin", label: "LinkedIn", columns: ["linkedinUrl"] },
  { key: "owner", label: "Owner", columns: ["ownerId"] },
  { key: "source", label: "Source", columns: ["leadSource"] },
  { key: "parent", label: "Part of", columns: ["parentId"] },
  { key: "description", label: "Description", columns: ["description"] },
  { key: "notes", label: "Notes", columns: ["notes"], canKeepBoth: true },
];

const isBlank = (value: unknown) => value === null || value === undefined || (typeof value === "string" && !value.trim());
const isEmpty = <Row>(field: MergeField<Row>, row: Row) => field.columns.every((c) => isBlank(row[c]));

/** True when there is something to choose: both have a value and they are not the same. */
export function differs<Row>(field: MergeField<Row>, a: Row, b: Row): boolean {
  if (isEmpty(field, a) || isEmpty(field, b)) return false;
  return field.columns.some((c) => String(a[c] ?? "").trim() !== String(b[c] ?? "").trim());
}

/** Keeps what the staying record says, and fills its gaps from the other. */
export function defaultChoice<Row>(field: MergeField<Row>, a: Row, b: Row): Choice {
  if (isEmpty(field, a)) return isEmpty(field, b) ? "a" : "b";
  const unset = field.weak !== undefined && a[field.columns[0]] === field.weak;
  return unset && differs(field, a, b) ? "b" : "a";
}

/** The columns of the merged record that come from the fields above. A choice nobody made is the default one. */
export function chosenValues<Row>(
  fields: readonly MergeField<Row>[],
  a: Row,
  b: Row,
  choices: Choices,
): Partial<Row> {
  const result: Partial<Row> = {};
  for (const field of fields) {
    const choice = choices[field.key] ?? defaultChoice(field, a, b);
    for (const column of field.columns) {
      if (choice === "both" && field.canKeepBoth && differs(field, a, b)) {
        result[column] = `${String(a[column]).trim()}\n\n${String(b[column]).trim()}` as Row[typeof column];
      } else {
        result[column] = (choice === "b" ? b : a)[column];
      }
    }
  }
  return result;
}

/** The choices for a custom field are keyed like its form control, "custom.seats". */
export function chosenCustom(a: unknown, b: unknown, choices: Choices): CustomValues {
  const mine = customValues(a);
  const theirs = customValues(b);
  const result: CustomValues = {};
  for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const choice = choices[`custom.${key}`] ?? (isBlank(mine[key]) ? "b" : "a");
    result[key] = (choice === "b" ? theirs : mine)[key] ?? null;
  }
  return Object.fromEntries(Object.entries(result).filter(([, v]) => !isBlank(v)));
}

/** Custom fields that both records fill in differently. */
export function differingCustom(fields: readonly CustomField[], a: unknown, b: unknown): CustomField[] {
  const mine = customValues(a);
  const theirs = customValues(b);
  return fields.filter((f) => !isBlank(mine[f.key]) && !isBlank(theirs[f.key]) && mine[f.key] !== theirs[f.key]);
}

const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);
const TAG_LIMIT = 20;

function shared<Row extends { tags: string[]; custom: unknown; createdAt: Date; lastContactedAt: Date | null }>(
  a: Row,
  b: Row,
  choices: Choices,
) {
  return {
    tags: [...new Set([...a.tags, ...b.tags])].slice(0, TAG_LIMIT),
    custom: chosenCustom(a.custom, b.custom, choices),
    createdAt: a.createdAt < b.createdAt ? a.createdAt : b.createdAt,
    lastContactedAt: later(a.lastContactedAt, b.lastContactedAt),
  };
}

/** What the staying contact is updated to. */
export function mergedContact(a: ContactRecord, b: ContactRecord, choices: Choices) {
  return {
    ...chosenValues(CONTACT_MERGE_FIELDS, a, b, choices),
    ...shared(a, b, choices),
    lastReplyAt: later(a.lastReplyAt, b.lastReplyAt),
  };
}

/** What the staying company is updated to. Its parent still has to be checked: see safeParent. */
export function mergedCompany(a: CompanyRecord, b: CompanyRecord, choices: Choices) {
  const newer = a.enrichedAt && (!b.enrichedAt || a.enrichedAt >= b.enrichedAt) ? a : b.enrichedAt ? b : a;
  const merged = chosenValues(COMPANY_MERGE_FIELDS, a, b, choices);
  // One belonging to the other cannot be kept: they are one company now.
  const ours = [a.id, b.id];
  const parentId = [merged.parentId, a.parentId, b.parentId].find((id) => id && !ours.includes(id)) ?? null;
  return {
    ...merged,
    ...shared(a, b, choices),
    parentId: merged.parentId ? parentId : null,
    logoUrl: a.logoUrl ?? b.logoUrl,
    enrichment: newer.enrichment,
    enrichedAt: newer.enrichedAt,
  };
}
