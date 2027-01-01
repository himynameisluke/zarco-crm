import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getTableConfig, type PgColumn } from "drizzle-orm/pg-core";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { activities, contacts, organizations } from "@/lib/db/schema";
import { STALE_ERROR } from "@/lib/forms";

import type { Tx } from "./contacts-delete";
import { mergedCompany, mergedContact, type Choices } from "./merge";
import { COMPANY_REFERENCES, CONTACT_REFERENCES } from "./merge-references";
import { contactName } from "./names";
import type { Viewer } from "./views";

// Merging, all in one transaction: either everything that pointed at the
// record that goes now points at the one that stays, or nothing changed.

export type MergeRequest = {
  keepId: string;
  goneId: string;
  choices: Choices;
  /** updatedAt of both as the person saw them. They chose between those values, not newer ones. */
  versions: { keep: string; gone: string };
};

type MergeResult = { error: string } | { merged: string };

const SAME = "Choose two different records to merge.";
const MISSING = "One of these no longer exists. A colleague may have merged or deleted it already.";

/** What moved, by column, so the audit entry can be used to put it back. */
type Moved = Record<string, string[]>;

export async function mergeContacts(viewer: Viewer, request: MergeRequest): Promise<MergeResult> {
  const { keepId, goneId, choices } = request;
  if (keepId === goneId) return { error: SAME };
  return db.transaction(async (tx) => {
    // Locked in a fixed order, so two merges of the same pair queue up rather than deadlock.
    const rows = await tx
      .select()
      .from(contacts)
      .where(and(eq(contacts.workspaceId, viewer.id), inArray(contacts.id, [keepId, goneId])))
      .orderBy(contacts.id)
      .for("update");
    const keep = rows.find((r) => r.id === keepId);
    const gone = rows.find((r) => r.id === goneId);
    if (!keep || !gone) return { error: MISSING };
    if (isStale(keep, request.versions.keep) || isStale(gone, request.versions.gone)) return { error: STALE_ERROR };

    await settleDoubles(tx, viewer.id, keepId, goneId);
    const moved = await moveReferences(tx, viewer.id, CONTACT_REFERENCES.moved, "contact", keepId, goneId);
    moved["deal_contacts.contact_id"] = await combineDealContacts(tx, viewer.id, keepId, goneId);
    moved["mailing_list_members.contact_id"] = await combineLists(tx, viewer.id, keepId, goneId);

    const values = mergedContact(keep, gone, choices);
    await keepOptOut(tx, viewer.id, [keep.email, gone.email], values.email ?? null);
    await tx.update(contacts).set({ ...values, updatedAt: new Date() }).where(eq(contacts.id, keepId));
    await record(tx, viewer, "contact", { keep, gone, moved, keepName: contactName(keep), goneName: contactName(gone) });
    await tx.delete(contacts).where(eq(contacts.id, goneId));
    return { merged: keepId };
  });
}

export async function mergeCompanies(viewer: Viewer, request: MergeRequest): Promise<MergeResult> {
  const { keepId, goneId, choices } = request;
  if (keepId === goneId) return { error: SAME };
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(organizations)
      .where(and(eq(organizations.workspaceId, viewer.id), inArray(organizations.id, [keepId, goneId])))
      .orderBy(organizations.id)
      .for("update");
    const keep = rows.find((r) => r.id === keepId);
    const gone = rows.find((r) => r.id === goneId);
    if (!keep || !gone) return { error: MISSING };
    if (isStale(keep, request.versions.keep) || isStale(gone, request.versions.gone)) return { error: STALE_ERROR };

    const moved = await moveReferences(tx, viewer.id, COMPANY_REFERENCES.moved, "organization", keepId, goneId);
    const values = mergedCompany(keep, gone, choices);
    // Everything under the one that goes is under this one now, so look for a loop after the move.
    if (values.parentId && (await isInside(tx, viewer.id, values.parentId, keepId))) values.parentId = null;
    await tx.update(organizations).set({ ...values, updatedAt: new Date() }).where(eq(organizations.id, keepId));
    await record(tx, viewer, "organization", { keep, gone, moved, keepName: keep.name, goneName: gone.name });
    await tx.delete(organizations).where(eq(organizations.id, goneId));
    return { merged: keepId };
  });
}

const isStale = (row: { updatedAt: Date }, version: string) => row.updatedAt.getTime() !== Date.parse(version);

/** Points every reference at the record that stays. */
async function moveReferences(
  tx: Tx,
  workspaceId: string,
  columns: PgColumn[],
  subject: "contact" | "organization",
  keepId: string,
  goneId: string,
): Promise<Moved> {
  const moved: Moved = {};
  const point = async (table: string, column: string, extra = sql``) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update ${sql.identifier(table)} set ${sql.identifier(column)} = ${keepId}
      where workspace_id = ${workspaceId} and ${sql.identifier(column)} = ${goneId} ${extra}
      returning id`);
    if (rows.length) moved[`${table}.${column}`] = rows.map((r) => r.id);
  };
  for (const column of columns) await point(getTableConfig(column.table).name, column.name);
  // A company that belonged to the one it is merged with would now belong to itself.
  if (subject === "organization") {
    await tx.update(organizations).set({ parentId: null }).where(and(eq(organizations.id, keepId), eq(organizations.parentId, keepId)));
  }
  // These two name their subject by type and id, with no foreign key.
  await point("activities", "subject_id", sql`and subject_type = ${subject}`);
  await point("tasks", "subject_id", sql`and subject_type = ${subject}`);

  // Ids inside text: links in the bell, and filters that somebody saved.
  await tx.execute(sql`
    update notifications set href = replace(href, ${goneId}, ${keepId})
    where workspace_id = ${workspaceId} and href like ${`%${goneId}%`}`);
  await tx.execute(sql`
    update saved_views set query = replace(query, ${goneId}, ${keepId})
    where workspace_id = ${workspaceId} and query like ${`%${goneId}%`}`);
  await tx.execute(sql`
    update mailing_lists set filters = replace(filters::text, ${goneId}, ${keepId})::jsonb
    where workspace_id = ${workspaceId} and filters::text like ${`%${goneId}%`}`);
  return moved;
}

/**
 * Two things one person must not have twice, settled while it is still known
 * which was whose. Both records part way through one sequence: the one further
 * along carries on, unless they have answered it as either. Both waiting for
 * the same campaign: one email is enough.
 */
async function settleDoubles(tx: Tx, workspaceId: string, keepId: string, goneId: string) {
  await tx.execute(sql`
    update sequence_enrollments e
    set status = 'replied', stopped_reason = 'replied', next_run_at = null, finished_at = now()
    from sequence_enrollments other
    where e.workspace_id = ${workspaceId} and e.status = 'active' and other.status = 'replied'
      and other.sequence_id = e.sequence_id
      and ((e.contact_id = ${goneId} and other.contact_id = ${keepId})
        or (e.contact_id = ${keepId} and other.contact_id = ${goneId}))`);
  await tx.execute(sql`
    update sequence_enrollments e
    set status = 'stopped', stopped_reason = 'merged', next_run_at = null, finished_at = now()
    from sequence_enrollments other
    where e.workspace_id = ${workspaceId} and e.status = 'active' and other.status = 'active'
      and other.sequence_id = e.sequence_id
      and ((e.contact_id = ${goneId} and other.contact_id = ${keepId} and e.next_step <= other.next_step)
        or (e.contact_id = ${keepId} and other.contact_id = ${goneId} and e.next_step < other.next_step))`);
  await tx.execute(sql`
    update email_sends s
    set status = 'failed', failure_reason = 'Not sent: merged with a contact who is getting this email'
    where s.workspace_id = ${workspaceId} and s.status = 'queued' and s.claimed_at is null
      and s.campaign_id is not null and s.contact_id in (${keepId}, ${goneId})
      and exists (
        select 1 from email_sends other
        where other.campaign_id = s.campaign_id and other.id <> s.id
          and other.contact_id in (${keepId}, ${goneId}) and other.contact_id <> s.contact_id
          and other.status not in ('failed', 'bounced')
          and (other.status <> 'queued' or s.contact_id = ${goneId}))`);
}

/** Both may be on a deal. The role is kept from whichever has one. */
async function combineDealContacts(tx: Tx, workspaceId: string, keepId: string, goneId: string): Promise<string[]> {
  await tx.execute(sql`
    insert into deal_contacts (workspace_id, deal_id, contact_id, role, created_at)
    select workspace_id, deal_id, ${keepId}::uuid, role, created_at from deal_contacts
    where workspace_id = ${workspaceId} and contact_id = ${goneId}
    on conflict (deal_id, contact_id) do update set role = coalesce(deal_contacts.role, excluded.role)`);
  const rows = await tx.execute<{ id: string }>(sql`
    delete from deal_contacts where workspace_id = ${workspaceId} and contact_id = ${goneId} returning deal_id as id`);
  return rows.map((r) => r.id);
}

async function combineLists(tx: Tx, workspaceId: string, keepId: string, goneId: string): Promise<string[]> {
  await tx.execute(sql`
    insert into mailing_list_members (workspace_id, list_id, contact_id, added_by, created_at)
    select workspace_id, list_id, ${keepId}::uuid, added_by, created_at from mailing_list_members
    where workspace_id = ${workspaceId} and contact_id = ${goneId}
    on conflict (list_id, contact_id) do nothing`);
  const rows = await tx.execute<{ id: string }>(sql`
    delete from mailing_list_members where workspace_id = ${workspaceId} and contact_id = ${goneId} returning list_id as id`);
  return rows.map((r) => r.id);
}

/**
 * Opt-outs are kept by address. If this person opted out at either one, the
 * address that stays is opted out too. A bounce is about the address, not the
 * person, so it does not carry over.
 */
async function keepOptOut(tx: Tx, workspaceId: string, addresses: (string | null)[], kept: string | null) {
  const others = addresses.filter((a): a is string => Boolean(a)).map((a) => a.toLowerCase());
  if (!kept || others.length === 0) return;
  await tx.execute(sql`
    insert into suppressions (workspace_id, email, reason, detail, created_by)
    select workspace_id, ${kept.toLowerCase()}, reason, ${"Merged with a contact who had opted out"}, created_by
    from suppressions
    where workspace_id = ${workspaceId} and reason in ('unsubscribed', 'complained', 'manual')
      and email in (${sql.join(others.map((o) => sql`${o}`), sql`, `)})
    limit 1
    on conflict (workspace_id, email) do nothing`);
}

type Row = { id: string; email?: string | null; domain?: string | null };

/** The timeline entry and the audit entry. The audit one holds both records as they were. */
async function record(
  tx: Tx,
  viewer: Viewer,
  type: "contact" | "organization",
  { keep, gone, moved, keepName, goneName }: { keep: Row; gone: Row; moved: Moved; keepName: string; goneName: string },
) {
  const detail = gone.email ?? gone.domain;
  await tx.insert(activities).values({
    workspaceId: viewer.id,
    type: "note",
    source: "system",
    subjectType: type,
    subjectId: keep.id,
    subject: `Merged with ${goneName}${detail && detail !== goneName ? ` (${detail})` : ""}`,
    createdBy: viewer.userId,
  });
  await audit(
    {
      workspaceId: viewer.id,
      actorId: viewer.userId,
      via: "web",
      action: `${type}.merged`,
      entityType: type,
      entityId: gone.id,
      summary: `Merged the ${type === "contact" ? "contact" : "company"} ${goneName} into ${keepName}`,
      before: { ...gone, mergedInto: keep.id, keptRecordBefore: keep, moved },
    },
    tx,
  );
}

/** True when `id` is `companyId` or is somewhere underneath it. */
export async function isInside(tx: Tx | typeof db, workspaceId: string, id: string, companyId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    with recursive above as (
      select id, parent_id from organizations where id = ${id} and workspace_id = ${workspaceId}
      union
      select o.id, o.parent_id from organizations o join above a on o.id = a.parent_id where o.workspace_id = ${workspaceId}
    )
    select 1 from above where id = ${companyId}`);
  return rows.length > 0;
}

/** Where a merged record went, so that old links still work. */
export async function mergedInto(workspaceId: string, type: "contact" | "organization", id: string): Promise<string | null> {
  const [row] = await db.execute<{ id: string | null }>(sql`
    select before->>'mergedInto' as id from audit_log
    where workspace_id = ${workspaceId} and action = ${`${type}.merged`} and entity_id = ${id}
    order by created_at desc limit 1`);
  return row?.id ?? null;
}
