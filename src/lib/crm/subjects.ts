import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { activities, contacts, deals, organizations, projects, tasks } from "@/lib/db/schema";

import { contactName } from "./names";

export type SubjectType = "contact" | "organization" | "deal" | "project";
export type SubjectRef = { type: SubjectType; id: string };

const PATHS: Record<SubjectType, string> = {
  contact: "/contacts",
  organization: "/organizations",
  deal: "/deals",
  project: "/projects",
};

/** The page of whatever a task or activity is about. */
export function subjectHref({ type, id }: SubjectRef): string {
  return `${PATHS[type]}/${id}`;
}

/**
 * Names for what tasks and activities are about. Their subject_id points at
 * one of four tables with no foreign key, so a name has to be looked up. The
 * map is keyed "type:id"; a record that has been deleted is not in it.
 */
export async function subjectNames(
  workspaceId: string,
  refs: Array<{ type: SubjectType | null; id: string | null }>,
): Promise<Map<string, string>> {
  const ids = (type: SubjectType) => [
    ...new Set(refs.filter((r) => r.type === type && r.id).map((r) => r.id as string)),
  ];
  const names = new Map<string, string>();
  const named = async (type: SubjectType, table: typeof deals | typeof organizations | typeof projects) => {
    const wanted = ids(type);
    if (wanted.length === 0) return;
    const rows = await db
      .select({ id: table.id, name: table.name })
      .from(table)
      .where(and(eq(table.workspaceId, workspaceId), inArray(table.id, wanted)));
    for (const r of rows) names.set(`${type}:${r.id}`, r.name);
  };
  const people = async () => {
    const wanted = ids("contact");
    if (wanted.length === 0) return;
    const rows = await db
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, wanted)));
    for (const r of rows) names.set(`contact:${r.id}`, contactName(r));
  };
  await Promise.all([people(), named("organization", organizations), named("deal", deals), named("project", projects)]);
  return names;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Deletes the timeline and tasks of a record that is being deleted. Nothing
 * else would: there is no foreign key to cascade. Call it in the same
 * transaction, and say so in the confirm dialog.
 */
export async function deleteSubjectRows(tx: Tx, workspaceId: string, { type, id }: SubjectRef) {
  await tx
    .delete(activities)
    .where(and(eq(activities.workspaceId, workspaceId), eq(activities.subjectType, type), eq(activities.subjectId, id)));
  await tx
    .delete(tasks)
    .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.subjectType, type), eq(tasks.subjectId, id)));
}
