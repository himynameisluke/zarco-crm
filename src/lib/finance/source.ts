import type { InvoiceLine, InvoicePayment, invoices } from "@/lib/db/schema";

// Where invoices come from. The rest of lib/finance, the pages and the
// notifications know nothing about any particular system: they work from this.
//
// To add one (Xero, Stripe), write one file beside this: a function that
// returns a FinanceSource for a workspace, and a Job that calls
// `syncInvoices(workspaceId, source)`. Then list the job in lib/jobs/registry.ts.

export type InvoiceStatus = (typeof invoices.$inferSelect)["status"];

/** One invoice, in the same terms whatever system it is from. Money is in pence, dates are UK dates. */
export type SourceInvoice = {
  /** Its id in the other system. Never changes, even if the number does. */
  externalId: string;
  number: string;
  customerName: string;
  status: InvoiceStatus;
  currency: string;
  issueDate: string;
  dueDate: string;
  subtotalPence: number;
  vatPence: number;
  totalPence: number;
  paidPence: number;
  paidAt: Date | null;
  poNumber: string | null;
  lines: InvoiceLine[];
  payments: InvoicePayment[];
  /** Where a person can open it in the other system. */
  externalUrl: string | null;
  /** The CRM's own records it belongs to, where the source knows them. */
  organizationId: string | null;
  licenceAccountId: string | null;
};

export type SourceAnswer = {
  invoices: SourceInvoice[];
  /** Ids of invoices that were there but could not be read. They are kept as they were. */
  unreadable: string[];
  /** True if anything was so broken that its id is not known. Nothing is then treated as gone. */
  incomplete: boolean;
};

export interface FinanceSource {
  /** Stored on each invoice. */
  id: (typeof invoices.$inferSelect)["source"];
  /** Every invoice the system holds. Throws if it cannot give a whole answer. */
  read(): Promise<SourceAnswer>;
}
