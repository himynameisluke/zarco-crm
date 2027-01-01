import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  contacts,
  deals,
  organizations,
  projectMilestones,
  projectPhases,
  projectRisks,
  projectTemplates,
  projects,
} from "@/lib/db/schema";
import { isWorkspaceMember } from "@/lib/workspace/members";

type EntityType =
  | "contact"
  | "organization"
  | "deal"
  | "project"
  | "phase"
  | "milestone"
  | "template"
  | "risk";

const ENTITY_TABLES = {
  contact: contacts,
  organization: organizations,
  deal: deals,
  project: projects,
  phase: projectPhases,
  milestone: projectMilestones,
  template: projectTemplates,
  risk: projectRisks,
} as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns true if the given entity exists AND belongs to the workspace.
 *
 * Used to validate foreign-key references supplied to write paths — both MCP
 * tools and web server actions (e.g. a deal's organizationId, a quote's
 * dealId, an activity's subjectId). Without this check a caller could create
 * rows that link across workspace boundaries, which would later leak data
 * through joins. Because Drizzle bypasses RLS, this app-layer check is the
 * only thing enforcing the boundary.
 *
 * Non-UUID ids return false rather than throwing — web form input isn't
 * always zod-uuid-validated, and a forged value shouldn't turn into a
 * Postgres 22P02 500.
 */
export async function entityInWorkspace(
  entityType: EntityType,
  id: string,
  workspaceId: string,
): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const table = ENTITY_TABLES[entityType];
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
    .limit(1);
  return Boolean(row);
}

/**
 * The same check the web actions make on an owner or assignee: without it a
 * record could be given to somebody in another workspace. Returns the tools'
 * usual invalid_reference answer, or null when there is nothing wrong.
 */
export async function memberReferenceError(
  workspaceId: string,
  userId: string | null | undefined,
  field: string,
): Promise<{ error: "invalid_reference"; message: string } | null> {
  if (userId && !(await isWorkspaceMember(workspaceId, userId))) {
    return { error: "invalid_reference", message: `${field} is not a member of this workspace` };
  }
  return null;
}
