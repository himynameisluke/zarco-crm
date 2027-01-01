import type { Tone } from "@/components/kit/pill";

import type { InvoiceStatus } from "./source";

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  issued: { label: "Sent", tone: "info" },
  partially_paid: { label: "Part paid", tone: "warn" },
  overdue: { label: "Overdue", tone: "crit" },
  paid: { label: "Paid", tone: "ok" },
  void: { label: "Void", tone: "neutral" },
};

const METHODS: Record<string, string> = {
  bank_transfer: "Bank transfer",
  bacs: "Bacs",
  faster_payment: "Faster payment",
  card: "Card",
  stripe: "Stripe",
  direct_debit: "Direct debit",
  cheque: "Cheque",
  credit_note: "Credit note",
};

export const paymentMethod = (method: string) => {
  const words = method.replaceAll("_", " ");
  return METHODS[method] ?? words.charAt(0).toUpperCase() + words.slice(1);
};
