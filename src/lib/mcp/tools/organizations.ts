import { z } from "zod";
import { and, desc, eq, gte, ilike, or } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { authUsers, contacts, deals, organizations } from "@/lib/db/schema";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { markOutside, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { givenFields, NOTHING_TO_CHANGE, ownerIdInput, webAddress } from "../inputs";
import { memberReferenceError } from "../scope";
import { withOwnerName } from "./owner-name";
import { formatMoney } from "../money";

function nullable(value: string | undefined | null): string | null {
  return value?.trim() || null;
}

/** Filled in from the company's own website and public registers, when nobody has typed something better. */
const LOOKED_UP = ["industry", "description", "addressLine", "enrichment"] as const;

export function registerOrganizationTools(server: McpServer) {
  server.registerTool(
    "find_organization",
    {
      description:
        "Search organizations by name or domain. Returns up to 20 matches with id, name, domain, industry, ownerName. Use get_organization for full details and related contacts/deals.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Substring match against name or domain"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const pattern = `%${query}%`;
      const rows = await db
        .select({
          id: organizations.id,
          name: organizations.name,
          domain: organizations.domain,
          industry: organizations.industry,
          ownerEmail: authUsers.email,
        })
        .from(organizations)
        .leftJoin(authUsers, eq(organizations.ownerId, authUsers.id))
        .where(
          and(
            eq(organizations.workspaceId, workspaceId),
            or(
              ilike(organizations.name, pattern),
              ilike(organizations.domain, pattern),
            ),
          ),
        )
        .orderBy(desc(organizations.updatedAt))
        .limit(20);
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        organizations: rows.map((row) => markOutside(withOwnerName(row), ["industry"])),
      });
    },
  );

  server.registerTool(
    "get_organization",
    {
      description:
        "Get a single organization with all fields, its contacts, and its deals. Heavy query — only use when you need the full graph.",
      inputSchema: {
        id: z.string().uuid().describe("Organization UUID"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);

      const [row] = await db
        .select({ org: organizations, ownerEmail: authUsers.email })
        .from(organizations)
        .leftJoin(authUsers, eq(organizations.ownerId, authUsers.id))
        .where(
          and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)),
        )
        .limit(1);

      if (!row) {
        return textResult({ error: "not_found", id });
      }
      const org = {
        ...row.org,
        ownerName: row.ownerEmail ? displayNameFromEmail(row.ownerEmail) : null,
      };

      const [orgContacts, orgDeals] = await Promise.all([
        db
          .select({
            id: contacts.id,
            firstName: contacts.firstName,
            lastName: contacts.lastName,
            email: contacts.email,
            title: contacts.title,
          })
          .from(contacts)
          .where(
            and(
              eq(contacts.workspaceId, workspaceId),
              eq(contacts.organizationId, id),
            ),
          )
          .orderBy(desc(contacts.updatedAt))
          .limit(50),
        db
          .select({
            id: deals.id,
            name: deals.name,
            type: deals.type,
            stage: deals.stage,
            valuePence: deals.valuePence,
            currency: deals.currency,
            closeDate: deals.closeDate,
          })
          .from(deals)
          .where(
            and(eq(deals.workspaceId, workspaceId), eq(deals.organizationId, id)),
          )
          .orderBy(desc(deals.updatedAt))
          .limit(50),
      ]);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        organization: markOutside(org, LOOKED_UP),
        contacts: orgContacts,
        deals: orgDeals.map((d) => ({ ...d, value: formatMoney(d.valuePence, d.currency) })),
      });
    },
  );

  server.registerTool(
    "create_organization",
    {
      description:
        "Create a new organization. Name is required; everything else optional. Returns the created organization with its UUID. Logs an audit activity.",
      inputSchema: {
        name: z.string().trim().min(1).max(200),
        domain: z.string().trim().max(200).optional(),
        website: webAddress.optional(),
        industry: z.string().trim().max(120).optional(),
        employeeCount: z.number().int().min(0).max(10_000_000).optional(),
        ownerId: ownerIdInput,
        notes: z.string().trim().max(5000).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);
      const ownerError = await memberReferenceError(workspaceId, input.ownerId, "ownerId");
      if (ownerError) return textResult(ownerError);

      const [inserted] = await db
        .insert(organizations)
        .values({
          workspaceId,
          name: input.name,
          domain: nullable(input.domain),
          website: nullable(input.website),
          industry: nullable(input.industry),
          employeeCount: input.employeeCount ?? null,
          notes: nullable(input.notes),
          ownerId: input.ownerId ?? userId,
        })
        .returning();

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "organization",
        subjectId: inserted.id,
        subject: `Created organization ${inserted.name}`,
        userId,
      });

      return textResult({ created: inserted });
    },
  );

  server.registerTool(
    "update_organization",
    {
      description:
        "Update an existing organization. Pass only the fields you want to change, and null to clear one. Passing none is an error. Returns the updated row. Logs an audit activity.",
      inputSchema: {
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(200).optional(),
        domain: z.string().trim().max(200).nullable().optional(),
        website: webAddress.nullable().optional(),
        industry: z.string().trim().max(120).nullable().optional(),
        employeeCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
        ownerId: z.string().uuid().nullable().optional().describe("An id from list_team_members"),
        notes: z.string().trim().max(5000).nullable().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const ownerError = await memberReferenceError(workspaceId, patch.ownerId, "ownerId");
      if (ownerError) return textResult(ownerError);

      const changes = givenFields(patch);
      const changedFields = Object.keys(changes);
      if (changedFields.length === 0) return textResult(NOTHING_TO_CHANGE);

      const [updated] = await db
        .update(organizations)
        .set({ ...changes, updatedAt: new Date() })
        .where(
          and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)),
        )
        .returning();

      if (!updated) return textResult({ error: "not_found", id });

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "organization",
        subjectId: id,
        subject: `Updated organization ${updated.name}`,
        body: `Changed: ${changedFields.join(", ")}`,
        userId,
      });

      return textResult({ note: OUTSIDE_TEXT_NOTE, updated: markOutside(updated, LOOKED_UP) });
    },
  );

  server.registerTool(
    "list_organizations",
    {
      description:
        "List organizations with optional filters. No query string required (unlike find_organization). Filters: industry (substring), createdSinceDays. Default limit 50, max 200. Ordered by updated_at desc. Rows carry ownerName (the account owner's display name, null when unowned).",
      inputSchema: {
        industry: z.string().trim().max(120).optional(),
        createdSinceDays: z.number().int().min(1).max(365).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ industry, createdSinceDays, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const filters = [
        eq(organizations.workspaceId, workspaceId),
        industry ? ilike(organizations.industry, `%${industry}%`) : undefined,
        createdSinceDays
          ? gte(
              organizations.createdAt,
              new Date(Date.now() - createdSinceDays * 24 * 60 * 60 * 1000),
            )
          : undefined,
      ].filter(Boolean) as Parameters<typeof and>[number][];

      const rows = await db
        .select({
          id: organizations.id,
          name: organizations.name,
          domain: organizations.domain,
          industry: organizations.industry,
          employeeCount: organizations.employeeCount,
          createdAt: organizations.createdAt,
          updatedAt: organizations.updatedAt,
          ownerEmail: authUsers.email,
        })
        .from(organizations)
        .leftJoin(authUsers, eq(organizations.ownerId, authUsers.id))
        .where(and(...filters))
        .orderBy(desc(organizations.updatedAt))
        .limit(limit);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        organizations: rows.map((row) => markOutside(withOwnerName(row), ["industry"])),
      });
    },
  );
}
