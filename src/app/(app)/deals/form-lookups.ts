"use server";

import { and, asc, eq } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { contactName } from "@/lib/crm/names";
import type { EntityOption } from "@/lib/crm/search";
import { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";
import { attachContacts } from "@/lib/email/threads";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

// What the deal form asks for while it is being filled in.

type Created = { option: EntityOption } | { error: string };

/** Adds a company with just a name. The rest can be filled in on its page. */
export async function addCompany(name: string): Promise<Created> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const clean = name.trim().slice(0, 200);
  if (!clean) return { error: "Type the company's name" };
  const [row] = await db
    .insert(organizations)
    .values({ workspaceId: workspace.id, name: clean, ownerId: user.id })
    .returning({ id: organizations.id });
  return { option: { id: row.id, label: clean } };
}

/** Adds a contact from a name or an email address, at the company already chosen. */
export async function addContact(text: string, organizationId: string | null): Promise<Created> {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const clean = text.trim().slice(0, 200);
  if (!clean) return { error: "Type the person's name" };
  if (organizationId && !(await entityInWorkspace("organization", organizationId, workspace.id))) {
    return { error: "That company has been deleted" };
  }
  const isEmail = /^\S+@\S+\.\S+$/.test(clean);
  const [firstName, ...rest] = clean.split(/\s+/);
  const values = isEmail
    ? { email: clean.toLowerCase() }
    : { firstName, lastName: rest.join(" ") || null };
  const [row] = await db
    .insert(contacts)
    .values({ workspaceId: workspace.id, organizationId, ownerId: user.id, lifecycleStage: "opportunity", ...values })
    .returning({ id: contacts.id });
  if (isEmail) await attachContacts(workspace.id, [row.id]);
  return { option: { id: row.id, label: clean } };
}

/** Who works at a company, to choose from without searching. */
export async function peopleAt(organizationId: string): Promise<EntityOption[]> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId)) return [];
  const rows = await db
    .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email, title: contacts.title })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspace.id), eq(contacts.organizationId, organizationId)))
    .orderBy(asc(contacts.createdAt))
    .limit(6);
  return rows.map((c) => ({ id: c.id, label: contactName(c), sublabel: c.title ?? undefined }));
}

/** The company a contact works at, or null. */
export async function companyOf(contactId: string): Promise<EntityOption | null> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(contactId)) return null;
  const [row] = await db
    .select({ id: organizations.id, label: organizations.name })
    .from(contacts)
    .innerJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspace.id)));
  return row ?? null;
}
