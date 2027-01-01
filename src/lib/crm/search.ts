"use server";

import { and, desc, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import { contacts, deals, organizations, projects } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";
import { hasEveryWord, hasPhone, matchRank, textOf } from "@/lib/search/match";
import { RANK, searchTerms } from "@/lib/search/text";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { contactName } from "./names";

export type EntityKind = "contact" | "organization" | "deal" | "project";
export type EntityOption = { id: string; label: string; sublabel?: string };

/**
 * Records for a picker: the best matches for what was typed, or the most
 * recently edited ones before anything is. Searching on the server means a
 * picker reaches every record and not just the newest 200. With
 * `companyFirst`, a company's id, that company's own records come first, but
 * never before one that is called exactly what was typed.
 */
export async function searchEntities(
  kind: EntityKind,
  query: string,
  companyFirst?: string,
): Promise<EntityOption[]> {
  const workspace = await requireCurrentWorkspace();
  const LIMIT = 20;
  const terms = searchTerms(query);
  // Nothing but punctuation was typed, and nothing is called that.
  if (!terms && query.trim()) return [];
  const matching = (columns: SQLWrapper[], phone?: PgColumn) =>
    terms ? sql`(${phone ? hasPhone(phone, terms) : sql`false`} or ${hasEveryWord(textOf(...columns), terms)})` : undefined;
  const bestFirst = (name: SQLWrapper, updatedAt: PgColumn, { exact = [], company }: { exact?: PgColumn[]; company?: PgColumn } = {}): SQL[] => {
    const rank = terms ? matchRank(name, terms, ...exact) : undefined;
    return [
      ...(rank ? [sql`(${rank}) = ${sql.raw(String(RANK.exact))} desc`] : []),
      ...(company && isUuid(companyFirst) ? [sql`(${company} is not distinct from ${companyFirst}::uuid) desc`] : []),
      ...(rank ? [sql`${rank} asc`] : []),
      desc(updatedAt),
    ];
  };

  if (kind === "contact") {
    const fullName = sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`;
    // As contactName() shows it: somebody with no name goes by their address.
    const name = sql`coalesce(nullif(trim(${fullName}), ''), ${contacts.email})`;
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
          matching([fullName, contacts.email, organizations.name, contacts.title], contacts.phone),
        ),
      )
      .orderBy(...bestFirst(name, contacts.updatedAt, { exact: [contacts.email], company: contacts.organizationId }))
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
          matching(
            [organizations.name, organizations.domain, organizations.companyNumber, organizations.city, organizations.postcode],
            organizations.phone,
          ),
        ),
      )
      .orderBy(...bestFirst(organizations.name, organizations.updatedAt, { exact: [organizations.domain] }))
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
        matching([table.name, organizations.name]),
      ),
    )
    .orderBy(...bestFirst(table.name, table.updatedAt, { company: table.organizationId }))
    .limit(LIMIT);
  return rows.map((r) => ({ id: r.id, label: r.name, sublabel: r.company ?? undefined }));
}
