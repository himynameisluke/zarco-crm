import { createHash } from "node:crypto";

import { businessDateString } from "@/lib/dates/business";
import type { WorkspaceSettings } from "@/lib/workspace/settings";

import { lineTotalPence, quoteTotals } from "./totals";

/**
 * A quote as the client reads it. The client's page, the PDF and the preview
 * in the CRM are all drawn from this and nothing else, so they say the same.
 */
export type QuoteDocument = {
  number: string;
  /** Calendar dates, YYYY-MM-DD. */
  date: string;
  validUntil: string | null;
  currency: string;
  issuer: {
    name: string;
    address: string;
    companyNumber: string;
    vatNumber: string;
    website: string;
  };
  customer: { company: string; contact: string | null };
  lines: Array<{ description: string; quantity: string; unitPricePence: number; totalPence: number }>;
  taxRate: string;
  subtotalPence: number;
  taxPence: number;
  totalPence: number;
  notes: string | null;
  terms: string | null;
};

type DocumentParts = {
  quote: {
    quoteNumber: string;
    sentAt: Date | null;
    createdAt: Date;
    validUntil: string | null;
    currency: string;
    taxRate: string;
    notes: string | null;
    terms: string | null;
    recipientName: string | null;
  };
  lines: Array<{ description: string; quantity: string; unitPricePence: number }>;
  company: string;
  contact: string | null;
  workspaceName: string;
  settings: Pick<
    WorkspaceSettings,
    "legalName" | "registeredAddress" | "companyNumber" | "vatNumber" | "website"
  >;
};

export function buildQuoteDocument({
  quote,
  lines,
  company,
  contact,
  workspaceName,
  settings,
}: DocumentParts): QuoteDocument {
  return {
    number: quote.quoteNumber,
    date: businessDateString(quote.sentAt ?? quote.createdAt),
    validUntil: quote.validUntil,
    currency: quote.currency,
    issuer: {
      name: settings.legalName.trim() || workspaceName,
      address: settings.registeredAddress.trim(),
      companyNumber: settings.companyNumber.trim(),
      vatNumber: settings.vatNumber.trim(),
      website: settings.website.trim(),
    },
    // Once it is sent, it stays addressed to the person it was sent to.
    customer: { company, contact: quote.recipientName ?? contact },
    lines: lines.map(({ description, quantity, unitPricePence }) => ({
      description,
      quantity,
      unitPricePence,
      totalPence: lineTotalPence({ quantity, unitPricePence }),
    })),
    taxRate: quote.taxRate,
    ...quoteTotals(lines, quote.taxRate),
    notes: quote.notes,
    terms: quote.terms,
  };
}

/** The same object always gives the same text, whatever order its keys were added in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** SHA-256 of everything on the document. Two documents that read differently never share one. */
export function documentHash(document: QuoteDocument): string {
  return createHash("sha256").update(canonical(document)).digest("hex");
}

// `quotes.decision_evidence` holds text by key. Before a decision it has only
// the quote's terms, which have no column of their own. Recording a decision
// adds who and what: the document as it was shown, its hash, the IP address
// and the browser.
type Evidence = Record<string, string> | null;

export const termsOf = (evidence: Evidence): string | null => evidence?.terms || null;

export const evidenceWithTerms = (terms: string | null): Evidence => (terms ? { terms } : null);

/** The document as the client saw it when they decided, or null if they have not. */
export function decidedDocument(evidence: Evidence): QuoteDocument | null {
  if (!evidence?.document) return null;
  return JSON.parse(evidence.document) as QuoteDocument;
}
