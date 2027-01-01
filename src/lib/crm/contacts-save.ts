import "server-only";
import { and, eq, ne, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";
import { carryOptOut } from "@/lib/email/suppressions";
import { formErrors, type FormState, formValues, joinErrors, STALE_ERROR, unchangedSince } from "@/lib/forms";
import { attachContacts } from "@/lib/email/threads";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { isWorkspaceMember } from "@/lib/workspace/members";

import { contactSchema } from "./contacts-form";
import { getCustomFields, mergeCustom, parseCustomFields } from "./custom-fields";
import { contactName } from "./names";
import { ownDomain, workDomain } from "./organizations-names";
import { refreshScores } from "./score-refresh";
import type { Viewer } from "./views";

// Saving what the contact form sent.

/** A record that looks like the one being typed. */
export type SimilarRecord = { id: string; name: string; detail: string; reason: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Saved = { id: string } | { problem: NonNullable<FormState> };

const problem = (field: string, error: string): { problem: NonNullable<FormState> } => ({
  problem: { error, fieldErrors: { [field]: error } },
});

/** The ids of lookalikes that were on screen when the person pressed Save. */
export const seenRecords = (formData: FormData) => String(formData.get("seen") ?? "").split(",");

async function readContactForm(viewer: Viewer, formData: FormData, existingCustom?: unknown) {
  const parsed = contactSchema.safeParse(formValues(formData));
  const fields = await getCustomFields(viewer.id, "contact");
  const custom = parseCustomFields(fields, formData, existingCustom);
  const errors = joinErrors(parsed.success ? null : formErrors(parsed.error), custom.fieldErrors);
  if (errors) return { problem: errors };
  const values = parsed.data!;
  if (values.organizationId && !(await entityInWorkspace("organization", values.organizationId, viewer.id))) {
    return problem("organizationId", "That company no longer exists");
  }
  if (values.ownerId && !(await isWorkspaceMember(viewer.id, values.ownerId))) {
    return problem("ownerId", "That person is not in this team");
  }
  return { values, custom: custom.values };
}

/** Stops a second record with an address we have, unless the person has been shown the first. */
async function unseenTwin(viewer: Viewer, email: string | null | undefined, formData: FormData, exceptId?: string) {
  if (!email) return null;
  const twins = await db
    .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, viewer.id),
        sql`lower(${contacts.email}) = ${email}`,
        exceptId ? ne(contacts.id, exceptId) : undefined,
      ),
    );
  const seen = seenRecords(formData);
  const twin = twins.find((t) => !seen.includes(t.id));
  return twin ? problem("email", `${contactName(twin)} already has this address. Save again to keep both.`) : null;
}

type ContactValues = Omit<typeof contacts.$inferInsert, "id" | "workspaceId">;

/** Adds a contact, for the form and for an assistant: with the mail we already had with them, and a score. */
export async function addContact(workspaceId: string, values: ContactValues): Promise<{ id: string }> {
  const [row] = await db.insert(contacts).values({ ...values, workspaceId }).returning({ id: contacts.id });
  if (values.email) await attachContacts(workspaceId, [row.id]);
  await refreshScores([row.id]);
  return row;
}

/**
 * Changes a contact, for the form and for an assistant. False if they have gone,
 * or changed since `version`. An opt-out goes with them to a new address.
 * `onNewAddress` is part of the same save.
 */
export async function changeContact(
  workspaceId: string,
  id: string,
  changes: Partial<ContactValues>,
  { version, onNewAddress }: { version?: string; onNewAddress?: (tx: Tx) => Promise<void> } = {},
): Promise<boolean> {
  const mine = and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId));
  const saved = await db.transaction(async (tx) => {
    const [before] = await tx.select({ email: contacts.email }).from(contacts).where(mine).for("update");
    const [row] = await tx
      .update(contacts)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(mine, unchangedSince(contacts.updatedAt, version)))
      .returning({ email: contacts.email });
    if (!row) return null;
    const isNewAddress = (row.email ?? "").toLowerCase() !== (before.email ?? "").toLowerCase();
    if (isNewAddress) {
      await carryOptOut(workspaceId, before.email, row.email, tx);
      await onNewAddress?.(tx);
    }
    return { isNewAddress, email: row.email };
  });
  if (!saved) return false;
  if (saved.isNewAddress && saved.email) await attachContacts(workspaceId, [id]);
  await refreshScores([id]);
  return true;
}

export async function saveNewContact(viewer: Viewer, formData: FormData): Promise<Saved> {
  const form = await readContactForm(viewer, formData);
  if ("problem" in form) return form;
  const twin = await unseenTwin(viewer, form.values.email, formData);
  if (twin) return twin;
  const { ownerId = viewer.userId, ...values } = form.values;
  return addContact(viewer.id, { ...values, ownerId, custom: mergeCustom({}, form.custom) });
}

export async function saveContact(viewer: Viewer, id: string, formData: FormData): Promise<Saved> {
  const mine = and(eq(contacts.id, id), eq(contacts.workspaceId, viewer.id));
  const [before] = await db.select({ custom: contacts.custom, email: contacts.email }).from(contacts).where(mine);
  if (!before) return { problem: { error: "This contact has been deleted or merged. Your changes were not saved." } };
  const form = await readContactForm(viewer, formData, before.custom);
  if ("problem" in form) return form;
  if (form.values.email !== before.email?.toLowerCase()) {
    const twin = await unseenTwin(viewer, form.values.email, formData, id);
    if (twin) return twin;
  }
  const changes = { ...form.values, custom: mergeCustom(before.custom, form.custom) };
  const saved = await changeContact(viewer.id, id, changes, { version: String(formData.get("version")) });
  return saved ? { id } : { problem: { error: STALE_ERROR } };
}

export type TypedContact = { firstName: string; lastName: string; email: string };

/** Contacts with the same address or the same full name as the one being typed. */
export async function findSimilarContacts(workspaceId: string, typed: TypedContact, exceptId?: string): Promise<SimilarRecord[]> {
  const email = typed.email.trim().toLowerCase();
  const name = `${typed.firstName.trim()} ${typed.lastName.trim()}`.toLowerCase();
  const sameEmail = email.includes("@") ? sql`lower(${contacts.email}) = ${email}` : undefined;
  const sameName =
    typed.firstName.trim() && typed.lastName.trim()
      ? sql`lower(concat_ws(' ', trim(${contacts.firstName}), trim(${contacts.lastName}))) = ${name}`
      : undefined;
  if (!sameEmail && !sameName) return [];
  const rows = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      title: contacts.title,
      company: organizations.name,
    })
    .from(contacts)
    .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
    .where(and(eq(contacts.workspaceId, workspaceId), exceptId ? ne(contacts.id, exceptId) : undefined, or(sameEmail, sameName)))
    .limit(5);
  return rows
    .map((r) => ({
      id: r.id,
      name: contactName(r),
      detail: [r.title, r.company, r.email].filter(Boolean).join(" · "),
      reason: email && r.email?.toLowerCase() === email ? "Same email address" : "Same name",
    }))
    .sort((a, b) => a.reason.localeCompare(b.reason));
}

/** The company whose domain is the one in this work address. */
export async function companyForEmail(workspaceId: string, email: string) {
  const domain = workDomain(email);
  if (!domain) return null;
  const [row] = await db
    .select({ id: organizations.id, label: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), sql`lower(${organizations.domain}) = ${domain}`))
    .limit(1);
  return row ?? null;
}

/** A company made on the way, from a name typed into a picker. */
export async function quickCompany(viewer: Viewer, name: string, email?: string): Promise<{ id: string; label: string }> {
  const [row] = await db
    .insert(organizations)
    .values({
      workspaceId: viewer.id,
      name: name.trim().slice(0, 200),
      domain: email ? workDomain(email) : ownDomain(name),
      ownerId: viewer.userId,
    })
    .returning({ id: organizations.id, label: organizations.name });
  return row;
}

