import { z } from "zod";
import { and, asc, desc, eq } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import {
  contacts,
  deals,
  organizations,
  quoteLineItems,
  quotes,
} from "@/lib/db/schema";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { businessDateString } from "@/lib/dates/business";
import { formatMoneyExact } from "@/lib/format";
import { dateField } from "@/lib/forms";
import { termsOf } from "@/lib/quotes/document";
import { MAX_DESCRIPTION, MAX_LINES, MAX_UNIT_PRICE_PENCE } from "@/lib/quotes/input";
import { statusIs } from "@/lib/quotes/queries";
import { quoteStatus, QUOTE_STATUSES } from "@/lib/quotes/status";
import { createQuote, quoteDefaults, updateQuote, type Quote, type Refusal } from "@/lib/quotes/writes";

const decimals = (places: number) => (n: number) => Math.abs(n * 10 ** places - Math.round(n * 10 ** places)) < 1e-6;

const lineItemSchema = z.object({
  description: z.string().trim().min(1).max(MAX_DESCRIPTION),
  quantity: z.number().min(0).max(100_000).refine(decimals(2), "At most 2 decimal places").default(1),
  unitPricePence: z.number().int().min(0).max(MAX_UNIT_PRICE_PENCE),
});

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code");

const taxRateSchema = z
  .number()
  .min(0)
  .max(1)
  .refine(decimals(4), "At most 4 decimal places (0.175 is 17.5%)");

const validUntilSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((v) => dateField.safeParse(v).success, "That date does not exist")
  .refine((v) => v >= businessDateString(), "That day has passed");

/** A quote for an assistant: its status as of today, and its terms rather than the record they are kept in. */
function describeQuote({ decisionEvidence, ...quote }: Quote) {
  return { ...quote, status: quoteStatus(quote), terms: termsOf(decisionEvidence) };
}

const refused = ({ error, field }: Refusal) =>
  textResult({ error: field ? "invalid_reference" : "invalid_state", message: error });

export function registerQuoteTools(server: McpServer) {
  server.registerTool(
    "create_quote",
    {
      description:
        "Create a draft quote with line items. dealId AND organizationId are required (quotes must trace back to a pipeline deal). contactId is optional. Quote number is auto-generated (Q-NNNN). Subtotal + total are computed from the line items + tax rate. Status starts at 'draft'; use send_quote to send. unitPricePence is integer pence (£15.50 = 1550). taxRate is decimal (0.2 = 20%); leave it out for the workspace's usual VAT, or pass 0 for no VAT. validUntil and terms also default to the workspace's settings. The deal, company and contact must belong together.",
      inputSchema: {
        dealId: z.string().uuid(),
        organizationId: z.string().uuid(),
        contactId: z.string().uuid().optional(),
        currency: currencySchema.default("GBP"),
        taxRate: taxRateSchema.optional(),
        validUntil: validUntilSchema.optional(),
        notes: z.string().trim().max(5000).optional(),
        terms: z.string().trim().max(10_000).optional(),
        lineItems: z.array(lineItemSchema).min(1).max(MAX_LINES),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const defaults = await quoteDefaults(workspaceId);
      const result = await createQuote(
        { workspaceId, userId, via: "mcp" },
        {
          dealId: input.dealId,
          organizationId: input.organizationId,
          contactId: input.contactId ?? null,
          currency: input.currency,
          taxRate: input.taxRate ?? defaults.taxRate,
          validUntil: input.validUntil ?? defaults.validUntil,
          notes: input.notes ?? null,
          terms: input.terms ?? defaults.terms,
          lines: input.lineItems,
        },
      );
      if ("error" in result) return refused(result);
      const { quote: inserted, lines: lineRows } = result;

      // Attribute on the deal timeline. dealId is always set now (required).
      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "deal",
        subjectId: inserted.dealId,
        subject: `Created quote ${inserted.quoteNumber}`,
        body: `${formatMoneyExact(inserted.totalPence, inserted.currency)}, ${input.lineItems.length} ${input.lineItems.length === 1 ? "line" : "lines"}`,
        userId,
      });

      return textResult({
        created: { ...describeQuote(inserted), lineItems: lineRows },
      });
    },
  );

  server.registerTool(
    "list_quotes",
    {
      description:
        "List quotes with optional filters. Filters: status, dealId, organizationId. Default limit 50.",
      inputSchema: {
        status: z.enum(QUOTE_STATUSES).optional(),
        dealId: z.string().uuid().optional(),
        organizationId: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ status, dealId, organizationId, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const filters = [
        eq(quotes.workspaceId, workspaceId),
        status ? statusIs(status) : undefined,
        dealId ? eq(quotes.dealId, dealId) : undefined,
        organizationId ? eq(quotes.organizationId, organizationId) : undefined,
      ].filter(Boolean) as Parameters<typeof and>[number][];

      const rows = await db
        .select({
          id: quotes.id,
          quoteNumber: quotes.quoteNumber,
          status: quotes.status,
          subtotalPence: quotes.subtotalPence,
          totalPence: quotes.totalPence,
          currency: quotes.currency,
          dealId: quotes.dealId,
          organizationId: quotes.organizationId,
          organizationName: organizations.name,
          contactId: quotes.contactId,
          validUntil: quotes.validUntil,
          createdAt: quotes.createdAt,
        })
        .from(quotes)
        .leftJoin(
          organizations,
          and(
            eq(quotes.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(...filters))
        .orderBy(desc(quotes.createdAt))
        .limit(limit);

      return textResult({
        count: rows.length,
        quotes: rows.map((row) => ({ ...row, status: quoteStatus(row) })),
      });
    },
  );

  server.registerTool(
    "get_quote",
    {
      description:
        "Get a single quote with its line items, plus linked deal/org/contact references.",
      inputSchema: {
        id: z.string().uuid(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const [quote] = await db
        .select()
        .from(quotes)
        .where(and(eq(quotes.id, id), eq(quotes.workspaceId, workspaceId)))
        .limit(1);
      if (!quote) return textResult({ error: "not_found", id });

      const items = await db
        .select()
        .from(quoteLineItems)
        .where(
          and(
            eq(quoteLineItems.quoteId, id),
            eq(quoteLineItems.workspaceId, workspaceId),
          ),
        )
        .orderBy(asc(quoteLineItems.sortOrder));

      const [linkedDeal] = quote.dealId
        ? await db
            .select({ id: deals.id, name: deals.name })
            .from(deals)
            .where(
              and(eq(deals.id, quote.dealId), eq(deals.workspaceId, workspaceId)),
            )
            .limit(1)
        : [null];
      const [linkedOrg] = quote.organizationId
        ? await db
            .select({ id: organizations.id, name: organizations.name })
            .from(organizations)
            .where(
              and(
                eq(organizations.id, quote.organizationId),
                eq(organizations.workspaceId, workspaceId),
              ),
            )
            .limit(1)
        : [null];
      const [linkedContact] = quote.contactId
        ? await db
            .select({
              id: contacts.id,
              firstName: contacts.firstName,
              lastName: contacts.lastName,
              email: contacts.email,
            })
            .from(contacts)
            .where(
              and(
                eq(contacts.id, quote.contactId),
                eq(contacts.workspaceId, workspaceId),
              ),
            )
            .limit(1)
        : [null];

      return textResult({
        quote: describeQuote(quote),
        lineItems: items,
        deal: linkedDeal,
        organization: linkedOrg,
        contact: linkedContact,
      });
    },
  );

  server.registerTool(
    "update_quote",
    {
      description:
        "Update an existing DRAFT quote. Pass only the fields you want to change. If you include `lineItems`, ALL existing line items are replaced. Subtotal/total are recomputed whenever lineItems or taxRate change. Sent/accepted quotes can't be edited (their public page is live) — create a new quote instead.",
      inputSchema: {
        id: z.string().uuid(),
        currency: currencySchema.optional(),
        taxRate: taxRateSchema.optional(),
        validUntil: validUntilSchema.nullable().optional(),
        notes: z.string().trim().max(5000).nullable().optional(),
        terms: z.string().trim().max(10_000).nullable().optional(),
        // dealId + organizationId are NOT NULL in the DB — re-assign only.
        dealId: z.string().uuid().optional(),
        organizationId: z.string().uuid().optional(),
        contactId: z.string().uuid().nullable().optional(),
        lineItems: z.array(lineItemSchema).min(1).max(MAX_LINES).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, lineItems, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const result = await updateQuote({ workspaceId, userId, via: "mcp" }, id, {
        ...patch,
        lines: lineItems,
      });
      if ("error" in result) return refused(result);
      const { quote: updated } = result;
      const changedFields = Object.entries({ ...patch, lineItems })
        .filter(([, value]) => value !== undefined)
        .map(([name]) => name);

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "deal",
        // dealId is NOT NULL in the DB, so the deal timeline always exists.
        subjectId: updated.dealId,
        subject: `Updated quote ${updated.quoteNumber}`,
        body:
          changedFields.length > 0
            ? `Changed: ${changedFields.join(", ")}`
            : undefined,
        userId,
      });

      return textResult({ updated: describeQuote(updated) });
    },
  );
}
