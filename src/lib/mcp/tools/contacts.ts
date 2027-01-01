import { z } from "zod";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { addContact, changeContact, findSimilarContacts } from "@/lib/crm/contacts-save";
import { db } from "@/lib/db";
import { activities, contacts, organizations } from "@/lib/db/schema";
import { stopForNewAddress } from "@/lib/marketing/sequences";
import { bestMatches } from "@/lib/search/query";
import { getWorkspaceMembers } from "@/lib/workspace/members";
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

/** In lower case, as the contact form saves them and the mailboxes look for them. */
const emailInput = z.string().trim().toLowerCase().email();

const DUPLICATES_NOTE =
  "possibleDuplicates lists contacts here already with the same address or the same full name: if there are any, tell the user, who can merge them in the CRM.";

const similarTo = (workspaceId: string, c: typeof contacts.$inferSelect) =>
  findSimilarContacts(workspaceId, { firstName: c.firstName ?? "", lastName: c.lastName ?? "", email: c.email ?? "" }, c.id);

async function contactRow(workspaceId: string, id: string) {
  const [row] = await db.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspaceId)));
  return row;
}

export function registerContactTools(server: McpServer) {
  server.registerTool(
    "find_contact",
    {
      description:
        "Search contacts by name, email, phone number, job title or company. Returns the 20 best matches, the closest first, with id, name, email, title, and organization name. total is how many match altogether. Use get_contact for full details.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Every word has to match, in any order (e.g. 'George Hemingway', or 'George Acme'). Capitals, accents and punctuation make no difference."),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      // The same search as the website's.
      const { ids, total } = await bestMatches(workspaceId, "contact", query, 20);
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
        .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, ids)));
      rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return textResult({ count: rows.length, total, contacts: rows });
    },
  );

  server.registerTool(
    "get_contact",
    {
      description:
        "Get a single contact with all fields plus the 20 most recent activities linked to them. lastContactedAt is the last call, meeting or email either way. custom holds this workspace's own fields. Use find_contact first if you don't know the id.",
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
          lifecycleStage: contacts.lifecycleStage,
          leadSource: contacts.leadSource,
          tags: contacts.tags,
          score: contacts.score,
          ownerId: contacts.ownerId,
          location: contacts.location,
          custom: contacts.custom,
          lastContactedAt: contacts.lastContactedAt,
          lastReplyAt: contacts.lastReplyAt,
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

      const owner = (await getWorkspaceMembers(workspaceId)).find((m) => m.id === contact.ownerId);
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
        contact: { ...contact, ownerName: owner?.name ?? null },
        recent_activities: recentActivities.map(markActivity),
      });
    },
  );

  server.registerTool(
    "create_contact",
    {
      description:
        "Create a new contact. First name is required; everything else optional. Returns the created contact with its UUID. Logs an audit activity tagged source='mcp'. " +
        DUPLICATES_NOTE,
      inputSchema: {
        firstName: z.string().trim().min(1).max(120),
        lastName: z.string().trim().max(120).optional(),
        email: emailInput.optional(),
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

      const { id } = await addContact(workspaceId, {
        firstName: input.firstName,
        lastName: nullable(input.lastName),
        email: nullable(input.email),
        phone: nullable(input.phone),
        title: nullable(input.title),
        linkedinUrl: nullable(input.linkedinUrl),
        organizationId: input.organizationId ?? null,
        notes: nullable(input.notes),
        ownerId: input.ownerId ?? userId,
      });
      const inserted = await contactRow(workspaceId, id);

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "contact",
        subjectId: inserted.id,
        subject: `Created contact ${fullName(inserted)}`,
        userId,
      });

      return textResult({ created: inserted, possibleDuplicates: await similarTo(workspaceId, inserted) });
    },
  );

  server.registerTool(
    "update_contact",
    {
      description:
        "Update an existing contact. Pass only the fields you want to change, and null to clear one. Passing none is an error. Somebody who has opted out of email stays opted out at a new address. Returns the updated contact. Logs an audit activity. If assistants may not send email here, changing the address also stops the email sequences they are in, until a person carries them on: stoppedSequences names them. " +
        DUPLICATES_NOTE,
      inputSchema: {
        id: z.string().uuid(),
        firstName: z.string().trim().min(1).max(120).optional(),
        lastName: z.string().trim().max(120).nullable().optional(),
        email: emailInput.nullable().optional(),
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

      const { assistantMaySend } = await getWorkspaceSettings(workspaceId);
      let stoppedSequences: string[] = [];
      const saved = await changeContact(workspaceId, id, changes, {
        // Otherwise an assistant that may not send could still choose who the next step goes to.
        onNewAddress: async (tx) => {
          if (!assistantMaySend) stoppedSequences = await stopForNewAddress(tx, workspaceId, id);
        },
      });
      const updated = saved ? await contactRow(workspaceId, id) : null;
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

      const renamed = ["firstName", "lastName", "email"].some((field) => field in changes);
      return textResult({
        updated,
        ...(renamed && { possibleDuplicates: await similarTo(workspaceId, updated) }),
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
        "List contacts with optional filters. No query string required (unlike find_contact). Filters: organizationId, createdSinceDays. Default limit 50, max 200. total is how many match, however many are returned. Ordered by updated_at desc.",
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
      const [{ total }] = await db.select({ total: count() }).from(contacts).where(and(...filters));

      return textResult({ count: rows.length, total, contacts: rows });
    },
  );
}
