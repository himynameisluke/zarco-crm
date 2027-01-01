import { z } from "zod";
import { and, desc, eq, gte, ilike, or } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { authUsers, contacts, deals, organizations } from "@/lib/db/schema";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { withOwnerName } from "./owner-name";
import { formatMoney } from "../money";

function nullable(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}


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
      return textResult({ count: rows.length, organizations: rows.map(withOwnerName) });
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
        organization: org,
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
        website: z.string().trim().url().max(500).optional(),
        industry: z.string().trim().max(120).optional(),
        employeeCount: z.number().int().min(0).max(10_000_000).optional(),
        notes: z.string().trim().max(5000).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);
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
          ownerId: userId,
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
        "Update an existing organization. Pass only the fields you want to change. Returns the updated row. Logs an audit activity.",
      inputSchema: {
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(200).optional(),
        domain: z.string().trim().max(200).optional(),
        website: z.string().trim().url().max(500).optional(),
        industry: z.string().trim().max(120).optional(),
        employeeCount: z.number().int().min(0).max(10_000_000).optional(),
        notes: z.string().trim().max(5000).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const updateValues: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updateValues.name = patch.name;
      if (patch.domain !== undefined) updateValues.domain = nullable(patch.domain);
      if (patch.website !== undefined) updateValues.website = nullable(patch.website);
      if (patch.industry !== undefined)
        updateValues.industry = nullable(patch.industry);
      if (patch.employeeCount !== undefined)
        updateValues.employeeCount = patch.employeeCount;
      if (patch.notes !== undefined) updateValues.notes = nullable(patch.notes);

      const [updated] = await db
        .update(organizations)
        .set(updateValues)
        .where(
          and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)),
        )
        .returning();

      if (!updated) return textResult({ error: "not_found", id });

      const changedFields = Object.keys(updateValues).filter(
        (k) => k !== "updatedAt",
      );

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "organization",
        subjectId: id,
        subject: `Updated organization ${updated.name}`,
        body:
          changedFields.length > 0
            ? `Changed: ${changedFields.join(", ")}`
            : undefined,
        userId,
      });

      return textResult({ updated });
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

      return textResult({ count: rows.length, organizations: rows.map(withOwnerName) });
    },
  );
}
