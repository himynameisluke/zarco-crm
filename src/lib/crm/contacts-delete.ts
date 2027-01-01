import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { activities, contacts, emailSends, tasks } from "@/lib/db/schema";

import { contactImpact, type ContactCounts, type DeleteImpact } from "./contacts-words";
import { contactName } from "./names";
import type { Viewer } from "./views";
import { idArray } from "./views-sql";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What deleting these people would take with it, and what would stay. */
export async function contactDeleteImpact(workspaceId: string, ids: string[]): Promise<DeleteImpact> {
  const ours = sql`any(${idArray(ids)})`;
  const [row] = await db.execute<ContactCounts>(sql`
    select
      (select count(*)::int from contacts where workspace_id = ${workspaceId} and id = ${ours}) as people,
      (select count(*)::int from activities where workspace_id = ${workspaceId} and subject_type = 'contact' and subject_id = ${ours}) as history,
      (select count(*)::int from tasks where workspace_id = ${workspaceId} and subject_type = 'contact' and subject_id = ${ours}) as tasks,
      (select count(distinct list_id)::int from mailing_list_members where workspace_id = ${workspaceId} and contact_id = ${ours}) as lists,
      (select count(*)::int from sequence_enrollments where workspace_id = ${workspaceId} and contact_id = ${ours} and status = 'active') as sequences,
      (select count(*)::int from email_sends where workspace_id = ${workspaceId} and contact_id = ${ours} and status = 'queued') as queued,
      (select count(*)::int from deals d where workspace_id = ${workspaceId} and (primary_contact_id = ${ours}
        or exists (select 1 from deal_contacts dc where dc.deal_id = d.id and dc.contact_id = ${ours}))) as deals,
      (select count(*)::int from quotes where workspace_id = ${workspaceId} and contact_id = ${ours}) as quotes,
      (select count(*)::int from email_threads where workspace_id = ${workspaceId} and contact_id = ${ours}) as threads
  `);
  return contactImpact(row);
}

/**
 * Deletes contacts and everything that only makes sense with them. Their deals,
 * quotes and email conversations stay. Quotes first take a copy of the name,
 * and email still waiting to go to them is stopped. Opt-outs are kept by
 * address, so adding the person again cannot undo one.
 *
 * Returns how many were deleted: fewer than asked for if a colleague got there first.
 */
export async function deleteContacts(viewer: Viewer, ids: string[]): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(contacts)
      .where(and(eq(contacts.workspaceId, viewer.id), sql`${contacts.id} = any(${idArray(ids)})`))
      .orderBy(asc(contacts.id))
      .for("update");
    if (rows.length === 0) return 0;
    const found = rows.map((r) => r.id);

    await tx.execute(sql`
      update quotes q set
        recipient_name = coalesce(q.recipient_name, nullif(concat_ws(' ', c.first_name, c.last_name), '')),
        recipient_email = coalesce(q.recipient_email, c.email)
      from contacts c
      where c.id = q.contact_id and q.workspace_id = ${viewer.id} and c.id = any(${idArray(found)})`);
    await tx
      .update(emailSends)
      .set({ status: "failed", failureReason: "Not sent: the contact was deleted" })
      .where(
        and(
          eq(emailSends.workspaceId, viewer.id),
          eq(emailSends.status, "queued"),
          sql`${emailSends.contactId} = any(${idArray(found)})`,
        ),
      );

    const gone = await deleteSubjects(tx, viewer.id, "contact", found);
    await audit(
      rows.map((row) => ({
        workspaceId: viewer.id,
        actorId: viewer.userId,
        via: "web" as const,
        action: "contact.deleted",
        entityType: "contact",
        entityId: row.id,
        summary: `Deleted the contact ${contactName(row)}`,
        before: { ...row, ...gone.get(row.id) },
      })),
      tx,
    );
    await tx.delete(contacts).where(and(eq(contacts.workspaceId, viewer.id), sql`${contacts.id} = any(${idArray(found)})`));
    return rows.length;
  });
}

type Removed = { activities: (typeof activities.$inferSelect)[]; tasks: (typeof tasks.$inferSelect)[] };

/**
 * deleteSubjectRows for many records at once. Returns what was removed, by
 * record, so that the audit entry holds it: it is the only copy left.
 */
export async function deleteSubjects(
  tx: Tx,
  workspaceId: string,
  type: "contact" | "organization",
  ids: string[],
): Promise<Map<string, Removed>> {
  const removed = new Map<string, Removed>(ids.map((id) => [id, { activities: [], tasks: [] }]));
  for (let i = 0; i < ids.length; i += 1000) {
    const some = ids.slice(i, i + 1000);
    const oldActivities = await tx
      .delete(activities)
      .where(and(eq(activities.workspaceId, workspaceId), eq(activities.subjectType, type), inArray(activities.subjectId, some)))
      .returning();
    for (const row of oldActivities) removed.get(row.subjectId)?.activities.push(row);
    const oldTasks = await tx
      .delete(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.subjectType, type), inArray(tasks.subjectId, some)))
      .returning();
    for (const row of oldTasks) if (row.subjectId) removed.get(row.subjectId)?.tasks.push(row);
  }
  return removed;
}
