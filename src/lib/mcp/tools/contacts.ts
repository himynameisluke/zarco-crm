import { z } from "zod";
import { and, desc, eq, gte, ilike, or, sql } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { activities, contacts, organizations } from "@/lib/db/schema";
import { stopForNewAddress } from "@/lib/marketing/sequences";
import { getWorkspaceSettings } from "@/lib/workspace/settings";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { markActivity, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { givenFields, NOTHING_TO_CHANGE, ownerIdInput, webAddress } from "../inputs";
import { entityInWorkspace, memberReferenceError } from "../scope";

function nullable(value: string | undefined | null): string | null {
  return value?.trim() || null;
}

function fullName(c: { firstName: string | null; lastName: string | null }) {
  return [c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed";
}

export function registerContactTools(server: McpServer) {
  server.registerTool(
    "find_contact",
    {
      description:
        "Search contacts by name or email. Returns up to 20 matches with id, name, email, title, and organization name. Use get_contact for full details.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Matches first name, last name, full name, or email. Multi-word queries (e.g. 'George Hemingway') match across first + last name."),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      // Match each whitespace-separated term against first name, last name, email,
      // or the full "first last" name — so "George Hemingway" matches a contact
      // whose first name is George and last name is Hemingway (single-field
      // substring matching missed these). All terms must match (AND).
      const fullNameExpr = sql`coalesce(${contacts.firstName}, '') || ' ' || coalesce(${contacts.lastName}, '')`;
      const terms = query.trim().split(/\s+/).filter(Boolean);
      const perTerm = terms.map((term) => {
        const p = `%${term}%`;
        return or(
          ilike(contacts.firstName, p),
          ilike(contacts.lastName, p),
          ilike(contacts.email, p),
          ilike(fullNameExpr, p),
        );
      });
      const search = perTerm.length
        ? and(...perTerm)
        : ilike(fullNameExpr, `%${query}%`);
      const rows = await db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          email: contacts.email,
          title: contacts.title,
          organizationName: organizations.name,
        })
        .from(contacts)
        .leftJoin(
          organizations,
          and(
            eq(contacts.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(eq(contacts.workspaceId, workspaceId), search))
        .orderBy(desc(contacts.updatedAt))
        .limit(20);
      return textResult({ count: rows.length, contacts: rows });
    },
  );

  server.registerTool(
    "get_contact",
    {
      description:
        "Get a single contact with all fields plus the 20 most recent activities linked to them. Use find_contact first if you don't know the id.",
      inputSchema: {
        id: z.string().uuid().describe("Contact UUID"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);

      const [contact] = await db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          email: contacts.email,
          phone: contacts.phone,
          title: contacts.title,
          linkedinUrl: contacts.linkedinUrl,
          notes: contacts.notes,
          organizationId: contacts.organizationId,
          organizationName: organizations.name,
          createdAt: contacts.createdAt,
          updatedAt: contacts.updatedAt,
        })
        .from(contacts)
        .leftJoin(
          organizations,
          and(
            eq(contacts.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)))
        .limit(1);

      if (!contact) {
        return textResult({ error: "not_found", id });
      }

      const recentActivities = await db
        .select({
          id: activities.id,
          type: activities.type,
          subject: activities.subject,
          body: activities.body,
          source: activities.source,
          occurredAt: activities.occurredAt,
        })
        .from(activities)
        .where(
          and(
            eq(activities.workspaceId, workspaceId),
            eq(activities.subjectType, "contact"),
            eq(activities.subjectId, id),
          ),
        )
        .orderBy(desc(activities.occurredAt))
        .limit(20);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        contact,
        recent_activities: recentActivities.map(markActivity),
      });
    },
  );

  server.registerTool(
    "create_contact",
    {
      description:
        "Create a new contact. First name is required; everything else optional. Returns the created contact with its UUID. Logs an audit activity tagged source='mcp'.",
      inputSchema: {
        firstName: z.string().trim().min(1).max(120),
        lastName: z.string().trim().max(120).optional(),
        email: z.string().trim().email().optional(),
        phone: z.string().trim().max(60).optional(),
        title: z.string().trim().max(120).optional(),
        linkedinUrl: webAddress.optional(),
        organizationId: z.string().uuid().optional(),
        ownerId: ownerIdInput,
        notes: z.string().trim().max(5000).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      if (
        input.organizationId &&
        !(await entityInWorkspace("organization", input.organizationId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: "organizationId does not exist in this workspace",
        });
      }
      const ownerError = await memberReferenceError(workspaceId, input.ownerId, "ownerId");
      if (ownerError) return textResult(ownerError);

      const [inserted] = await db
        .insert(contacts)
        .values({
          workspaceId,
          firstName: input.firstName,
          lastName: nullable(input.lastName),
          email: nullable(input.email),
          phone: nullable(input.phone),
          title: nullable(input.title),
          linkedinUrl: nullable(input.linkedinUrl),
          organizationId: input.organizationId ?? null,
          notes: nullable(input.notes),
          ownerId: input.ownerId ?? userId,
        })
        .returning();

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "contact",
        subjectId: inserted.id,
        subject: `Created contact ${fullName(inserted)}`,
        userId,
      });

      return textResult({ created: inserted });
    },
  );

  server.registerTool(
    "update_contact",
    {
      description:
        "Update an existing contact. Pass only the fields you want to change, and null to clear one. Passing none is an error. Returns the updated contact. Logs an audit activity. If assistants may not send email here, changing the address also stops the email sequences they are in, until a person carries them on: stoppedSequences names them.",
      inputSchema: {
        id: z.string().uuid(),
        firstName: z.string().trim().min(1).max(120).optional(),
        lastName: z.string().trim().max(120).nullable().optional(),
        email: z.string().trim().email().nullable().optional(),
        phone: z.string().trim().max(60).nullable().optional(),
        title: z.string().trim().max(120).nullable().optional(),
        linkedinUrl: webAddress.nullable().optional(),
        organizationId: z.string().uuid().nullable().optional(),
        ownerId: z.string().uuid().nullable().optional().describe("An id from list_team_members"),
        notes: z.string().trim().max(5000).nullable().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      if (
        patch.organizationId &&
        !(await entityInWorkspace("organization", patch.organizationId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: "organizationId does not exist in this workspace",
        });
      }

      const ownerError = await memberReferenceError(workspaceId, patch.ownerId, "ownerId");
      if (ownerError) return textResult(ownerError);

      const changes = givenFields(patch);
      const changedFields = Object.keys(changes);
      if (changedFields.length === 0) return textResult(NOTHING_TO_CHANGE);

      const mine = and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId));
      const { assistantMaySend } = await getWorkspaceSettings(workspaceId);
      const { updated, stoppedSequences } = await db.transaction(async (tx) => {
        const [before] = await tx.select({ email: contacts.email }).from(contacts).where(mine).for("update");
        const [updated] = await tx
          .update(contacts)
          .set({ ...changes, updatedAt: new Date() })
          .where(mine)
          .returning();
        // Otherwise an assistant that may not send could still choose who the next step goes to.
        const isNewAddress = updated && (before.email ?? "").toLowerCase() !== (updated.email ?? "").toLowerCase();
        const stoppedSequences =
          isNewAddress && !assistantMaySend ? await stopForNewAddress(tx, workspaceId, id) : [];
        return { updated, stoppedSequences };
      });

      if (!updated) {
        return textResult({ error: "not_found", id });
      }

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "contact",
        subjectId: id,
        subject: `Updated contact ${fullName(updated)}`,
        body: [
          `Changed: ${changedFields.join(", ")}`,
          stoppedSequences.length > 0 ? `Stopped, because the address is new: ${stoppedSequences.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        userId,
      });

      return textResult({
        updated,
        ...(stoppedSequences.length > 0
          ? {
              stoppedSequences,
              message:
                "Their address changed, so these email sequences stopped for them. Tell the user: somebody has to check the address and press Carry on in each one.",
            }
          : {}),
      });
    },
  );

  server.registerTool(
    "list_contacts",
    {
      description:
        "List contacts with optional filters. No query string required (unlike find_contact). Filters: organizationId, createdSinceDays. Default limit 50, max 200. Ordered by updated_at desc.",
      inputSchema: {
        organizationId: z.string().uuid().optional(),
        createdSinceDays: z.number().int().min(1).max(365).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ organizationId, createdSinceDays, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const filters = [
        eq(contacts.workspaceId, workspaceId),
        organizationId ? eq(contacts.organizationId, organizationId) : undefined,
        createdSinceDays
          ? gte(
              contacts.createdAt,
              new Date(Date.now() - createdSinceDays * 24 * 60 * 60 * 1000),
            )
          : undefined,
      ].filter(Boolean) as Parameters<typeof and>[number][];

      const rows = await db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          email: contacts.email,
          phone: contacts.phone,
          title: contacts.title,
          organizationId: contacts.organizationId,
          organizationName: organizations.name,
          createdAt: contacts.createdAt,
          updatedAt: contacts.updatedAt,
        })
        .from(contacts)
        .leftJoin(
          organizations,
          and(
            eq(contacts.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(...filters))
        .orderBy(desc(contacts.updatedAt))
        .limit(limit);

      return textResult({ count: rows.length, contacts: rows });
    },
  );
}
