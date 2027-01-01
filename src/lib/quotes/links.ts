"use server";

import { and, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { contactName } from "@/lib/crm/names";
import type { EntityOption } from "@/lib/crm/search";
import { db } from "@/lib/db";
import { contacts, deals, organizations } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

// What the quote form asks for while somebody is choosing who the quote is for.

export type LinkedDeal = {
  deal: EntityOption;
  company: EntityOption | null;
  contact: EntityOption | null;
  currency: string;
};

/** A deal with its company and main contact, to fill in the rest of the form. */
export async function lookUpDeal(id: string): Promise<LinkedDeal | null> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({
      name: deals.name,
      currency: deals.currency,
      companyId: organizations.id,
      company: organizations.name,
      contactId: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
    })
    .from(deals)
    .leftJoin(organizations, eq(organizations.id, deals.organizationId))
    .leftJoin(contacts, eq(contacts.id, deals.primaryContactId))
    .where(and(eq(deals.id, id), eq(deals.workspaceId, workspace.id)))
    .limit(1);
  if (!row) return null;
  return {
    deal: { id, label: row.name },
    company: row.companyId ? { id: row.companyId, label: row.company ?? "" } : null,
    contact: row.contactId ? { id: row.contactId, label: contactName(row) } : null,
    currency: row.currency,
  };
}

/** The company a contact works at. */
export async function lookUpContactCompany(id: string): Promise<EntityOption | null> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ id: organizations.id, label: organizations.name })
    .from(contacts)
    .innerJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspace.id)))
    .limit(1);
  return row ?? null;
}

type Created = { option: EntityOption } | { error: string };

/** Adds a company, contact or deal by name alone, from the picker. */
export async function createFromPicker(
  kind: "organization" | "contact" | "deal",
  typed: string,
  companyId: string | null,
): Promise<Created> {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  const name = typed.trim().replace(/\s+/g, " ");
  if (!name || name.length > 200) return { error: "Use a name of up to 200 characters" };
  if (companyId && !(await entityInWorkspace("organization", companyId, workspace.id))) {
    return { error: "That company is no longer here. Choose another." };
  }
  const owned = { workspaceId: workspace.id, ownerId: user.id };

  if (kind === "organization") {
    const [row] = await db.insert(organizations).values({ ...owned, name }).returning({ id: organizations.id });
    return { option: { id: row.id, label: name } };
  }
  if (!companyId) return { error: "Choose the company first" };
  if (kind === "deal") {
    const [row] = await db
      .insert(deals)
      .values({ ...owned, name, organizationId: companyId })
      .returning({ id: deals.id });
    return { option: { id: row.id, label: name } };
  }
  const [firstName, ...rest] = name.split(" ");
  const [row] = await db
    .insert(contacts)
    .values({ ...owned, firstName, lastName: rest.join(" ") || null, organizationId: companyId })
    .returning({ id: contacts.id });
  return { option: { id: row.id, label: name } };
}
