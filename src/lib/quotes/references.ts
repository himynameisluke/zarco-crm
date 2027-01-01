import "server-only";
import { and, eq } from "drizzle-orm";

import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { contacts, dealContacts, deals, organizations } from "@/lib/db/schema";

type Reader = Pick<typeof db, "select">;
export type QuoteReferences = { organizationId: string; dealId: string; contactId: string | null };
export type ReferenceProblem = { field: keyof QuoteReferences; message: string };

/**
 * A quote's company, deal and contact must be about the same customer, or one
 * customer's prices reach another. A contact at a different company is fine
 * only when they are on the deal, such as a consultant buying for the client.
 */
export async function checkReferences(
  workspaceId: string,
  { organizationId, dealId, contactId }: QuoteReferences,
  reader: Reader = db,
): Promise<ReferenceProblem | null> {
  const [company] = await reader
    .select({ name: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.id, organizationId), eq(organizations.workspaceId, workspaceId)));
  if (!company) return { field: "organizationId", message: "That company is no longer here. Choose another." };

  const [deal] = await reader
    .select({ organizationId: deals.organizationId, primaryContactId: deals.primaryContactId, company: organizations.name })
    .from(deals)
    .leftJoin(organizations, eq(organizations.id, deals.organizationId))
    .where(and(eq(deals.id, dealId), eq(deals.workspaceId, workspaceId)));
  if (!deal) return { field: "dealId", message: "That deal is no longer here. Choose another." };
  if (deal.organizationId && deal.organizationId !== organizationId) {
    return { field: "dealId", message: `This deal is with ${deal.company}, not ${company.name}.` };
  }

  if (!contactId) return null;
  const [contact] = await reader
    .select({
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      organizationId: contacts.organizationId,
      company: organizations.name,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)));
  if (!contact) return { field: "contactId", message: "That contact is no longer here. Choose another." };
  if (!contact.organizationId || contact.organizationId === organizationId || deal.primaryContactId === contactId) {
    return null;
  }
  const [onDeal] = await reader
    .select({ id: dealContacts.contactId })
    .from(dealContacts)
    .where(and(eq(dealContacts.dealId, dealId), eq(dealContacts.contactId, contactId)));
  if (onDeal) return null;
  return {
    field: "contactId",
    message: `${contactName(contact)} works at ${contact.company}, not ${company.name}.`,
  };
}
