import "server-only";
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql, sum, type SQL } from "drizzle-orm";
import { alias, type PgColumn } from "drizzle-orm/pg-core";

import { contactName } from "@/lib/crm/names";
import { businessDateString } from "@/lib/dates/business";
import { db } from "@/lib/db";
import { authUsers, contacts, deals, organizations, quoteLineItems, quotes, workspaces } from "@/lib/db/schema";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { buildQuoteDocument, decidedDocument, termsOf, type QuoteDocument } from "./document";
import type { QuoteFilters, QuoteSort } from "./list-params";
import { quoteStatus, type QuoteStatus } from "./status";

type Reader = Pick<typeof db, "select">;

/** quoteStatus() as a WHERE clause. */
export function statusIs(status: QuoteStatus): SQL | undefined {
  const today = businessDateString();
  const past = lt(quotes.validUntil, today);
  switch (status) {
    case "expired":
      return or(eq(quotes.status, "expired"), and(inArray(quotes.status, ["sent", "viewed"]), past));
    case "sent":
    case "viewed":
      return and(eq(quotes.status, status), sql`(${quotes.validUntil} is null or ${quotes.validUntil} >= ${today})`);
    default:
      return eq(quotes.status, status);
  }
}

/** Sent, and still waiting for the client to answer. */
export const awaitingAnswer = () => or(statusIs("sent"), statusIs("viewed"));

const contains = (column: PgColumn | SQL, query: string) =>
  sql`${column} ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`;

function matching(workspaceId: string, { q, status, ownerId, from, to }: QuoteFilters) {
  const contact = sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`;
  return and(
    eq(quotes.workspaceId, workspaceId),
    q
      ? or(
          contains(quotes.quoteNumber, q),
          contains(organizations.name, q),
          contains(deals.name, q),
          contains(contact, q),
          contains(quotes.recipientName, q),
        )
      : undefined,
    status ? statusIs(status) : undefined,
    ownerId ? eq(quotes.createdBy, ownerId) : undefined,
    from ? gte(quotes.createdAt, from) : undefined,
    to ? lt(quotes.createdAt, to) : undefined,
  );
}

const SORT_COLUMNS: Record<QuoteSort["by"], PgColumn | SQL> = {
  number: quotes.quoteNumber,
  company: sql`lower(${organizations.name})`,
  total: quotes.totalPence,
  valid: quotes.validUntil,
  created: quotes.createdAt,
};

export async function listQuotes(
  workspaceId: string,
  filters: QuoteFilters,
  { sort, limit, offset = 0 }: { sort: QuoteSort; limit: number; offset?: number },
) {
  const column = SORT_COLUMNS[sort.by];
  const rows = await db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      status: quotes.status,
      subtotalPence: quotes.subtotalPence,
      totalPence: quotes.totalPence,
      currency: quotes.currency,
      validUntil: quotes.validUntil,
      createdAt: quotes.createdAt,
      sentAt: quotes.sentAt,
      viewedAt: quotes.viewedAt,
      acceptedAt: quotes.acceptedAt,
      declinedAt: quotes.declinedAt,
      recipientName: quotes.recipientName,
      contactId: quotes.contactId,
      contactFirstName: contacts.firstName,
      contactLastName: contacts.lastName,
      contactEmail: contacts.email,
      company: organizations.name,
      deal: deals.name,
      ownerEmail: authUsers.email,
    })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(deals, eq(deals.id, quotes.dealId))
    .leftJoin(contacts, eq(contacts.id, quotes.contactId))
    .leftJoin(authUsers, eq(authUsers.id, quotes.createdBy))
    .where(matching(workspaceId, filters))
    .orderBy(
      sort.direction === "asc" ? sql`${column} asc nulls last` : sql`${column} desc nulls last`,
      desc(quotes.createdAt),
      desc(quotes.id),
    )
    .limit(limit)
    .offset(offset);

  return rows.map(({ contactId, contactFirstName, contactLastName, contactEmail, ownerEmail, ...row }) => ({
    ...row,
    status: quoteStatus(row),
    contact:
      row.recipientName ??
      (contactId
        ? contactName({ firstName: contactFirstName, lastName: contactLastName, email: contactEmail })
        : null),
    owner: ownerEmail ? displayNameFromEmail(ownerEmail) : null,
  }));
}

export type QuoteRow = Awaited<ReturnType<typeof listQuotes>>[number];

type Money = { currency: string; pence: number };
export type QuoteGroup = { count: number; money: Money[] };

/** How many quotes match, and what they come to in each currency. */
export async function sumQuotes(workspaceId: string, filters: QuoteFilters, also?: SQL): Promise<QuoteGroup> {
  const rows = await db
    .select({ currency: quotes.currency, count: count(), pence: sum(quotes.totalPence).mapWith(Number) })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(deals, eq(deals.id, quotes.dealId))
    .leftJoin(contacts, eq(contacts.id, quotes.contactId))
    .where(and(matching(workspaceId, filters), also))
    .groupBy(quotes.currency)
    .orderBy(desc(count()));
  return {
    count: rows.reduce((total, r) => total + r.count, 0),
    money: rows.map(({ currency, pence }) => ({ currency, pence })),
  };
}

/** A quote with everything its page shows. Null if this workspace has no such quote. */
export async function getQuote(workspaceId: string, id: string) {
  const original = alias(quotes, "original");
  const [row] = await db
    .select({
      quote: quotes,
      company: organizations.name,
      deal: { id: deals.id, name: deals.name, organizationId: deals.organizationId },
      contact: {
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        organizationId: contacts.organizationId,
      },
      ownerEmail: authUsers.email,
      revisionOf: { id: original.id, quoteNumber: original.quoteNumber },
    })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(deals, eq(deals.id, quotes.dealId))
    .leftJoin(contacts, eq(contacts.id, quotes.contactId))
    .leftJoin(authUsers, eq(authUsers.id, quotes.createdBy))
    .leftJoin(original, eq(original.id, quotes.revisionOfId))
    .where(and(eq(quotes.id, id), eq(quotes.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  const revisions = await db
    .select({ id: quotes.id, quoteNumber: quotes.quoteNumber, status: quotes.status })
    .from(quotes)
    .where(and(eq(quotes.revisionOfId, id), eq(quotes.workspaceId, workspaceId)))
    .orderBy(asc(quotes.createdAt));
  return {
    ...row,
    status: quoteStatus(row.quote),
    terms: termsOf(row.quote.decisionEvidence),
    owner: row.ownerEmail ? displayNameFromEmail(row.ownerEmail) : null,
    revisions,
  };
}

export type QuoteDetail = NonNullable<Awaited<ReturnType<typeof getQuote>>>;

/**
 * What the client reads. Once they have decided, it is what they saw then,
 * even if the company or our own details have changed since.
 */
export async function loadQuoteDocument(quoteId: string, reader: Reader = db): Promise<QuoteDocument | null> {
  const [row] = await reader
    .select({
      quote: quotes,
      company: organizations.name,
      contact: {
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
      },
      workspaceName: workspaces.name,
    })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(workspaces, eq(workspaces.id, quotes.workspaceId))
    .leftJoin(contacts, eq(contacts.id, quotes.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) return null;
  const decided = decidedDocument(row.quote.decisionEvidence);
  if (decided) return decided;

  const lines = await loadLines(quoteId, reader);
  return buildQuoteDocument({
    quote: { ...row.quote, terms: termsOf(row.quote.decisionEvidence) },
    lines,
    company: row.company,
    contact: row.contact?.id ? contactName(row.contact) : null,
    workspaceName: row.workspaceName,
    settings: await getWorkspaceSettings(row.quote.workspaceId),
  });
}

export async function loadLines(quoteId: string, reader: Reader = db) {
  return reader
    .select({
      description: quoteLineItems.description,
      quantity: quoteLineItems.quantity,
      unitPricePence: quoteLineItems.unitPricePence,
    })
    .from(quoteLineItems)
    .where(eq(quoteLineItems.quoteId, quoteId))
    .orderBy(asc(quoteLineItems.sortOrder), asc(quoteLineItems.id));
}

/** The quote behind a client's link. A draft is not public, so it is not found. */
export async function findPublicQuote(token: string) {
  const [quote] = await db
    .select()
    .from(quotes)
    .where(and(eq(quotes.publicToken, token), sql`${quotes.status} <> 'draft'`))
    .limit(1);
  if (!quote) return null;
  // The newest version of this quote that has been sent.
  const [newer] = await db
    .select({
      quoteNumber: quotes.quoteNumber,
      publicToken: quotes.publicToken,
      organizationId: quotes.organizationId,
    })
    .from(quotes)
    .where(
      and(
        eq(quotes.revisionOfId, quote.id),
        eq(quotes.workspaceId, quote.workspaceId),
        sql`${quotes.status} <> 'draft'`,
      ),
    )
    .orderBy(desc(quotes.sentAt))
    .limit(1);
  return { quote, status: quoteStatus(quote), newer: newer ?? null };
}
