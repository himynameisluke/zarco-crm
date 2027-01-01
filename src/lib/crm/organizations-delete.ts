import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema";

import { deleteSubjects, type Tx } from "./contacts-delete";
import { companyImpact, type CompanyCounts, type DeleteImpact } from "./contacts-words";
import { counted, listed, type Viewer } from "./views";
import { idArray } from "./views-sql";

/**
 * Companies that have quotes or contracts, and how many. A quote cannot exist
 * without its company, and a contract without one drops out of renewals, so
 * these have to be dealt with first.
 */
async function blockedCompanies(tx: Tx | typeof db, workspaceId: string, ids: string[]): Promise<DeleteImpact["blocked"]> {
  const rows = await tx.execute<{ id: string; name: string; quotes: number; contracts: number }>(sql`
    select o.id, o.name, coalesce(q.n, 0)::int as quotes, coalesce(c.n, 0)::int as contracts
    from organizations o
    left join (select organization_id, count(*) n from quotes where workspace_id = ${workspaceId} group by 1) q on q.organization_id = o.id
    left join (select organization_id, count(*) n from contracts where workspace_id = ${workspaceId} group by 1) c on c.organization_id = o.id
    where o.workspace_id = ${workspaceId} and o.id = any(${idArray(ids)}) and (q.n > 0 or c.n > 0)
    order by o.name`);
  return rows.map(({ id, name, quotes, contracts }) => ({
    id,
    name,
    reason: listed([quotes && counted(quotes, "quote"), contracts && counted(contracts, "contract")].filter((s) => s !== 0)),
  }));
}

/** What deleting these companies would take with it, what would stay, and which cannot go yet. */
export async function companyDeleteImpact(workspaceId: string, ids: string[]): Promise<DeleteImpact> {
  const blocked = await blockedCompanies(db, workspaceId, ids);
  const kept = new Set(blocked.map((b) => b.id));
  const ours = sql`any(${idArray(ids.filter((id) => !kept.has(id)))})`;
  const [row] = await db.execute<CompanyCounts>(sql`
    select
      (select count(*)::int from organizations where workspace_id = ${workspaceId} and id = ${ours}) as companies,
      (select count(*)::int from activities where workspace_id = ${workspaceId} and subject_type = 'organization' and subject_id = ${ours}) as history,
      (select count(*)::int from tasks where workspace_id = ${workspaceId} and subject_type = 'organization' and subject_id = ${ours}) as tasks,
      (select count(*)::int from contacts where workspace_id = ${workspaceId} and organization_id = ${ours}) as people,
      (select count(*)::int from deals where workspace_id = ${workspaceId} and organization_id = ${ours}) as deals,
      (select count(*)::int from projects where workspace_id = ${workspaceId} and organization_id = ${ours}) as projects,
      (select count(*)::int from organizations where workspace_id = ${workspaceId} and parent_id = ${ours}) as children,
      (select count(*)::int from email_threads where workspace_id = ${workspaceId} and organization_id = ${ours}) as threads,
      (select count(*)::int from licence_accounts where workspace_id = ${workspaceId} and organization_id = ${ours}) as licences,
      (select count(*)::int from invoices where workspace_id = ${workspaceId} and organization_id = ${ours}) as invoices
  `);
  return companyImpact(row, blocked);
}

/**
 * Deletes companies with their own timeline and tasks. Everything else that
 * belonged to one stays, without it. Any with quotes or contracts are left
 * alone and returned in `kept`.
 */
export async function deleteCompanies(
  viewer: Viewer,
  ids: string[],
): Promise<{ deleted: number; kept: DeleteImpact["blocked"] }> {
  return db.transaction(async (tx) => {
    // Locked first: a quote being added for one of these now waits, and then
    // fails cleanly, instead of arriving between the check and the delete.
    const rows = await tx
      .select()
      .from(organizations)
      .where(and(eq(organizations.workspaceId, viewer.id), sql`${organizations.id} = any(${idArray(ids)})`))
      .orderBy(asc(organizations.id))
      .for("update");
    const kept = await blockedCompanies(tx, viewer.id, rows.map((r) => r.id));
    const keep = new Set(kept.map((k) => k.id));
    const going = rows.filter((r) => !keep.has(r.id));
    if (going.length === 0) return { deleted: 0, kept };

    const found = going.map((r) => r.id);
    const gone = await deleteSubjects(tx, viewer.id, "organization", found);
    await audit(
      going.map((row) => ({
        workspaceId: viewer.id,
        actorId: viewer.userId,
        via: "web" as const,
        action: "organization.deleted",
        entityType: "organization",
        entityId: row.id,
        summary: `Deleted the company ${row.name}`,
        before: { ...row, ...gone.get(row.id) },
      })),
      tx,
    );
    await tx
      .delete(organizations)
      .where(and(eq(organizations.workspaceId, viewer.id), sql`${organizations.id} = any(${idArray(found)})`));
    return { deleted: going.length, kept };
  });
}
