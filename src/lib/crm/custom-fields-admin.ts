import "server-only";
import { and, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { contacts, customFields, deals, organizations } from "@/lib/db/schema";

import { customKey, type CustomEntity, type CustomFieldType } from "./custom-fields-values";
import { counted, type Viewer } from "./views";

// Changing which extra fields there are. Only owners and admins get here.

const TABLE = { contact: contacts, organization: organizations, deal: deals };
export const MAX_FIELDS = 50;

export type FieldInput = { label: string; type: CustomFieldType; options: string[] };

const fieldsOf = (workspaceId: string, entity: CustomEntity) =>
  and(eq(customFields.workspaceId, workspaceId), eq(customFields.entity, entity));

const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function addField(viewer: Viewer, entity: CustomEntity, input: FieldInput): Promise<string | null> {
  return db.transaction(async (tx) => {
    // One at a time, so that two people adding "Region" get one field and not an error page.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`custom-fields:${viewer.id}`}, 0))`);
    const existing = await tx.select().from(customFields).where(fieldsOf(viewer.id, entity));
    if (existing.some((f) => sameLabel(f.label, input.label))) return "There is a field with that name already";
    if (existing.length >= MAX_FIELDS) return `${MAX_FIELDS} fields is the most you can have`;
    await tx.insert(customFields).values({
      ...input,
      workspaceId: viewer.id,
      entity,
      key: customKey(input.label, existing.map((f) => f.key)),
      position: Math.max(-1, ...existing.map((f) => f.position)) + 1,
    });
    return null;
  });
}

/** Renames a field or changes its choices. The type stays: the values already saved are of that type. */
export async function editField(viewer: Viewer, id: string, input: Omit<FieldInput, "type">): Promise<string | null> {
  const rows = await db.select().from(customFields).where(eq(customFields.workspaceId, viewer.id));
  const field = rows.find((f) => f.id === id);
  if (!field) return "This field has been removed";
  if (rows.some((f) => f.entity === field.entity && f.id !== id && sameLabel(f.label, input.label))) {
    return "There is a field with that name already";
  }
  await db
    .update(customFields)
    .set({ label: input.label, options: field.type === "select" ? input.options : [] })
    .where(and(eq(customFields.id, id), eq(customFields.workspaceId, viewer.id)));
  return null;
}

/** Puts a field one place up or down. */
export async function moveField(viewer: Viewer, id: string, by: -1 | 1): Promise<void> {
  await db.transaction(async (tx) => {
    const [field] = await tx
      .select({ entity: customFields.entity })
      .from(customFields)
      .where(and(eq(customFields.id, id), eq(customFields.workspaceId, viewer.id)));
    if (!field) return;
    const ordered = await tx
      .select({ id: customFields.id })
      .from(customFields)
      .where(fieldsOf(viewer.id, field.entity))
      .orderBy(customFields.position, customFields.createdAt)
      .for("update");
    const from = ordered.findIndex((f) => f.id === id);
    const to = from + by;
    if (to < 0 || to >= ordered.length) return;
    [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
    for (const [position, f] of ordered.entries()) {
      await tx.update(customFields).set({ position }).where(eq(customFields.id, f.id));
    }
  });
}

/** How many records have something in each field, by field id. */
export async function countFieldUse(workspaceId: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; used: number }>(sql`
    select f.id, (case f.entity
      when 'contact' then (select count(*) from contacts r where r.workspace_id = ${workspaceId} and r.custom ? f.key)
      when 'organization' then (select count(*) from organizations r where r.workspace_id = ${workspaceId} and r.custom ? f.key)
      else (select count(*) from deals r where r.workspace_id = ${workspaceId} and r.custom ? f.key) end)::int as used
    from custom_fields f where f.workspace_id = ${workspaceId}`);
  return new Map(rows.map((r) => [r.id, r.used]));
}

/**
 * Removes a field and what was filled in under it. Left behind, the values
 * would come back to life in the next field of that name. The audit entry
 * keeps them.
 */
export async function removeField(viewer: Viewer, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [field] = await tx
      .delete(customFields)
      .where(and(eq(customFields.id, id), eq(customFields.workspaceId, viewer.id)))
      .returning();
    if (!field) return false;
    const table = TABLE[field.entity];
    const mine = and(eq(table.workspaceId, viewer.id), sql`${table.custom} ? ${field.key}`);
    const values = await tx
      .select({ id: table.id, value: sql<unknown>`${table.custom} -> ${field.key}::text` })
      .from(table)
      .where(mine)
      .for("update");
    await tx.update(table).set({ custom: sql`${table.custom} - ${field.key}::text` }).where(mine);
    await audit(
      {
        workspaceId: viewer.id,
        actorId: viewer.userId,
        via: "web",
        action: "custom_field.removed",
        entityType: "custom_field",
        entityId: field.id,
        summary: `Removed the ${field.entity === "organization" ? "company" : field.entity} field ${field.label}, filled in on ${counted(values.length, "record")}`,
        before: { ...field, values: Object.fromEntries(values.map((v) => [v.id, v.value])) },
      },
      tx,
    );
    return true;
  });
}
