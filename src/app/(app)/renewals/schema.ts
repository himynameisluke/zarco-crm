import { z } from "zod";

import { DEAL_STAGES } from "@/app/(app)/deals/schema";
import type { Tone } from "@/components/kit/pill";
import { dateField, idField, moneyField, requiredText, textField } from "@/lib/forms";

export const CONTRACT_STATUSES = ["active", "renewed", "lapsed", "cancelled"] as const;
export const CONTRACT_BILLING_PERIODS = ["monthly", "quarterly", "annual", "one_off"] as const;

export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export type ContractBillingPeriod = (typeof CONTRACT_BILLING_PERIODS)[number];

export const CONTRACT_STATUS: Record<ContractStatus, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "ok" },
  renewed: { label: "Replaced by a new one", tone: "info" },
  lapsed: { label: "Lapsed", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "crit" },
};

/** One-off work does not lapse. It finishes. */
export function contractStatus(contract: { status: ContractStatus; billingPeriod: ContractBillingPeriod }) {
  return contract.status === "lapsed" && contract.billingPeriod === "one_off"
    ? { label: "Finished", tone: "neutral" as Tone }
    : CONTRACT_STATUS[contract.status];
}

export const BILLING_PERIOD_LABELS: Record<ContractBillingPeriod, string> = {
  monthly: "Every month",
  quarterly: "Every quarter",
  annual: "Every year",
  one_off: "Once",
};

/** After an amount: "£3,900 a month". */
export const PER_PERIOD: Record<ContractBillingPeriod, string> = {
  monthly: "a month",
  quarterly: "a quarter",
  annual: "a year",
  one_off: "once",
};

const PERIODS_PER_YEAR: Record<ContractBillingPeriod, number> = {
  monthly: 12,
  quarterly: 4,
  annual: 1,
  one_off: 0,
};

/** What a contract brings in over a year. One-off work brings in nothing that recurs. */
export const yearlyPence = (valuePence: number | null, period: ContractBillingPeriod): number =>
  (valuePence ?? 0) * PERIODS_PER_YEAR[period];

/** The price each time that comes to an amount over a year, to the nearest penny. */
export const pricePence = (yearly: number, period: Exclude<ContractBillingPeriod, "one_off">): number =>
  Math.round(yearly / PERIODS_PER_YEAR[period]);

/** What to put after "Price" in a label: "£", or the code of another currency. */
export const currencySign = (currency: string) => (currency === "GBP" ? "£" : currency);

/**
 * What is wrong with a contract's dates and terms, or null. The form, the
 * "Renew" dialog and the MCP tools all ask here, so none of them can save what
 * the others would refuse.
 */
export function contractProblem(contract: {
  startDate: string;
  endDate: string;
  billingPeriod: ContractBillingPeriod;
  autoRenew: boolean;
}): { field: "endDate" | "autoRenew"; message: string } | null {
  if (contract.endDate <= contract.startDate) {
    return { field: "endDate", message: "The end date must be after the start date" };
  }
  if (contract.autoRenew && contract.billingPeriod === "one_off") {
    return { field: "autoRenew", message: "One-off work cannot renew by itself" };
  }
  return null;
}

const requiredDate = (message: string) => dateField.pipe(z.string({ error: message }));

export const contractFormSchema = z.object({
  name: requiredText("Give the contract a name"),
  organizationId: idField,
  dealId: idField,
  ownerId: idField,
  // Only on the edit form. A new contract is active.
  status: z.enum(CONTRACT_STATUSES).default("active"),
  valuePence: moneyField,
  currency: z.string({ error: "Choose a currency" }).regex(/^[A-Z]{3}$/, "Choose a currency"),
  billingPeriod: z.enum(CONTRACT_BILLING_PERIODS, { error: "Choose how often it is billed" }),
  startDate: requiredDate("Enter the start date"),
  endDate: requiredDate("Enter the end date"),
  autoRenew: z.string().optional().transform((v) => v === "yes"),
  notes: textField(5000),
});

export const renewFormSchema = z.object({
  endDate: requiredDate("Enter the new end date"),
  valuePence: moneyField,
  /** The stage the renewal deal was showing, when it is to be marked as won as well. */
  winDealFrom: z.enum(DEAL_STAGES).optional(),
});
