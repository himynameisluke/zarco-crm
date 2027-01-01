"use server";

import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import { contacts, deals, organizations, projects } from "@/lib/db/schema";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { contactName } from "./names";

export type EntityKind = "contact" | "organization" | "deal" | "project";
export type EntityOption = { id: string; label: string; sublabel?: string };

/** Case-insensitive "contains", with % and _ taken literally. */
const contains = (column: PgColumn | SQL, query: string) =>
  sql`${column} ilike ${`%${query.replace(/[\\%_]/g, "\\$&")}%`}`;

/**
 * Records for a picker: the best matches for what was typed, or the most
 * recently edited ones before anything is. Searching on the server means a
 * picker reaches every record and not just the newest 200.
 */
export async function searchEntities(kind: EntityKind, query: string): Promise<EntityOption[]> {
  const workspace = await requireCurrentWorkspace();
  const q = query.trim().slice(0, 100);
  const LIMIT = 20;

  if (kind === "contact") {
    const fullName = sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`;
    const rows = await db
      .select({
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        company: organizations.name,
      })
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .where(
        and(
          eq(contacts.workspaceId, workspace.id),
          q ? or(contains(fullName, q), contains(contacts.email, q), contains(organizations.name, q)) : undefined,
        ),
      )
      .orderBy(desc(contacts.updatedAt))
      .limit(LIMIT);
    return rows.map((r) => ({
      id: r.id,
      label: contactName(r),
      sublabel: [r.company, r.email].filter(Boolean).join(" · ") || undefined,
    }));
  }

  if (kind === "organization") {
    const rows = await db
      .select({ id: organizations.id, name: organizations.name, domain: organizations.domain })
      .from(organizations)
      .where(
        and(
          eq(organizations.workspaceId, workspace.id),
          q ? or(contains(organizations.name, q), contains(organizations.domain, q)) : undefined,
        ),
      )
      .orderBy(desc(organizations.updatedAt))
      .limit(LIMIT);
    return rows.map((r) => ({ id: r.id, label: r.name, sublabel: r.domain ?? undefined }));
  }

  const table = kind === "deal" ? deals : projects;
  const rows = await db
    .select({ id: table.id, name: table.name, company: organizations.name })
    .from(table)
    .leftJoin(organizations, eq(organizations.id, table.organizationId))
    .where(
      and(
        eq(table.workspaceId, workspace.id),
        q ? or(contains(table.name, q), contains(organizations.name, q)) : undefined,
      ),
    )
    .orderBy(desc(table.updatedAt))
    .limit(LIMIT);
  return rows.map((r) => ({ id: r.id, label: r.name, sublabel: r.company ?? undefined }));
}
