import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailTemplates } from "@/lib/db/schema";

export type EmailTemplate = typeof emailTemplates.$inferSelect;

const matching = (workspaceId: string, query: string) =>
  and(
    eq(emailTemplates.workspaceId, workspaceId),
    query
      ? sql`concat_ws(' ', ${emailTemplates.name}, ${emailTemplates.subject}) ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`
      : undefined,
  );

export async function listTemplates(
  workspaceId: string,
  { query = "", limit = 200, offset = 0 }: { query?: string; limit?: number; offset?: number } = {},
) {
  const where = matching(workspaceId, query);
  const [templates, total] = await Promise.all([
    db.select().from(emailTemplates).where(where).orderBy(desc(emailTemplates.updatedAt)).limit(limit).offset(offset),
    db.$count(emailTemplates, where),
  ]);
  return { templates, total };
}

export async function getTemplate(workspaceId: string, id: string): Promise<EmailTemplate | null> {
  const [row] = await db
    .select()
    .from(emailTemplates)
    .where(and(eq(emailTemplates.id, id), eq(emailTemplates.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

/** What a template picker needs, newest first. */
export async function templateOptions(workspaceId: string) {
  const { templates } = await listTemplates(workspaceId);
  return templates.map(({ id, name, subject, bodyHtml }) => ({ id, name, subject, bodyHtml }));
}
