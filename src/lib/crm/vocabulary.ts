import type { Tone } from "@/components/kit/pill";

// The words the CRM uses for its own text columns, in one place: forms, lists,
// filters, imports and the MCP server all read from here. Pure, so anything
// can import it. To add a value, add a line; there is no migration.

export type Term<V extends string> = { value: V; label: string; tone?: Tone };

/** organizations.kind */
export const COMPANY_KINDS = [
  { value: "prospect", label: "Prospect", tone: "info" },
  { value: "customer", label: "Customer", tone: "ok" },
  { value: "partner", label: "Partner", tone: "petal" },
  { value: "former", label: "Former customer", tone: "neutral" },
  { value: "supplier", label: "Supplier", tone: "neutral" },
  { value: "other", label: "Other", tone: "neutral" },
] as const satisfies readonly Term<string>[];
export type CompanyKind = (typeof COMPANY_KINDS)[number]["value"];

/** contacts.lifecycle_stage */
export const LIFECYCLE_STAGES = [
  { value: "lead", label: "Lead", tone: "info" },
  { value: "qualified", label: "Qualified", tone: "info" },
  { value: "opportunity", label: "In a deal", tone: "petal" },
  { value: "customer", label: "Customer", tone: "ok" },
  { value: "former", label: "Former customer", tone: "neutral" },
  { value: "other", label: "Other", tone: "neutral" },
] as const satisfies readonly Term<string>[];
export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number]["value"];

/** lead_source on organizations, contacts and deals */
export const LEAD_SOURCES = [
  { value: "website", label: "Website" },
  { value: "referral", label: "Referral" },
  { value: "partner", label: "Partner" },
  { value: "outbound", label: "Outbound" },
  { value: "event", label: "Event" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "inbound", label: "They got in touch" },
  { value: "other", label: "Other" },
] as const satisfies readonly Term<string>[];
export type LeadSource = (typeof LEAD_SOURCES)[number]["value"];

/** deal_contacts.role */
export const DEAL_ROLES = [
  { value: "decision_maker", label: "Decision maker" },
  { value: "champion", label: "Champion" },
  { value: "technical", label: "Technical" },
  { value: "finance", label: "Finance" },
  { value: "legal", label: "Legal" },
  { value: "user", label: "User" },
  { value: "blocker", label: "Against it" },
] as const satisfies readonly Term<string>[];
export type DealRole = (typeof DEAL_ROLES)[number]["value"];

/** The label and colour for a stored value. An unknown value is shown as it is. */
export function term(terms: readonly Term<string>[], value: string | null | undefined): Term<string> {
  if (!value) return { value: "", label: "—", tone: "neutral" };
  return terms.find((t) => t.value === value) ?? { value, label: value, tone: "neutral" };
}

export function isTerm<V extends string>(terms: readonly Term<V>[], value: unknown): value is V {
  return terms.some((t) => t.value === value);
}

const TAG_MAX = 20;

/** Tags as stored: trimmed, lower-case, no duplicates, at most 20 of 40 characters. */
export function normaliseTags(input: string | readonly string[] | null | undefined): string[] {
  const parts = typeof input === "string" ? input.split(",") : (input ?? []);
  const clean = parts.map((t) => t.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40));
  return [...new Set(clean.filter(Boolean))].slice(0, TAG_MAX);
}
