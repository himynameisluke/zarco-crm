import { z } from "zod";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { domainField } from "@/lib/crm/organizations-form";
import { findSimilarCompanies } from "@/lib/crm/organizations-save";
import { db } from "@/lib/db";
import { authUsers, contacts, deals, organizations } from "@/lib/db/schema";
import { enrichInBackground } from "@/lib/enrichment";
import { bestMatches } from "@/lib/search/query";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { auditMcpWrite } from "../audit";
import { contains } from "../contains";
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

const DUPLICATES_NOTE =
  "possibleDuplicates lists organizations here already with the same domain or the same or nearly the same name: if there are any, tell the user, who can merge them in the CRM.";

const DOMAIN_INPUT = "The company's own email domain, e.g. acme.co.uk. Not one that anyone can use, such as gmail.com.";

const similarTo = (workspaceId: string, o: typeof organizations.$inferSelect) =>
  findSimilarCompanies(workspaceId, { name: o.name, domain: o.domain ?? "" }, o.id);

/** "https://www.Acme.co.uk/about" as "acme.co.uk", by the same rule as the company form. */
function readDomain(typed: string | null | undefined) {
  const read = domainField.safeParse(typed);
  return read.success
    ? { domain: read.data ?? null }
    : { problem: { error: "invalid_input", message: `domain: ${read.error.issues[0].message}` } };
}

export function registerOrganizationTools(server: McpServer) {
  server.registerTool(
    "find_organization",
    {
      description:
        "Search organizations by name, domain, phone number, company number, town or postcode. Returns the 20 best matches, the closest first, with id, name, domain, industry, ownerName. total is how many match altogether. Use get_organization for full details and related contacts/deals.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Every word has to match, in any order. Capitals, accents and punctuation make no difference."),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      // The same search as the website's.
      const { ids, total } = await bestMatches(workspaceId, "organization", query, 20);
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
        .where(and(eq(organizations.workspaceId, workspaceId), inArray(organizations.id, ids)));
      rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        total,
        organizations: rows.map((row) => markOutside(withOwnerName(row), ["industry"])),
      });
    },
  );

  server.registerTool(
    "get_organization",
    {
      description:
        "Get a single organization with all fields, its contacts, and its deals, the 50 most recently updated of each. contactsTotal and dealsTotal are how many there are altogether: use list_contacts for more of its contacts. Heavy query — only use when you need the full graph.",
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

      const ofOrg = {
        contacts: and(eq(contacts.workspaceId, workspaceId), eq(contacts.organizationId, id)),
        deals: and(eq(deals.workspaceId, workspaceId), eq(deals.organizationId, id)),
      };
      const [orgContacts, orgDeals, [contactCount], [dealCount]] = await Promise.all([
        db
          .select({
            id: contacts.id,
            firstName: contacts.firstName,
            lastName: contacts.lastName,
            email: contacts.email,
            title: contacts.title,
          })
          .from(contacts)
          .where(ofOrg.contacts)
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
          .where(ofOrg.deals)
          .orderBy(desc(deals.updatedAt))
          .limit(50),
        db.select({ n: count() }).from(contacts).where(ofOrg.contacts),
        db.select({ n: count() }).from(deals).where(ofOrg.deals),
      ]);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        organization: markOutside(org, LOOKED_UP),
        contacts: orgContacts,
        contactsTotal: contactCount.n,
        deals: orgDeals.map((d) => ({ ...d, value: formatMoney(d.valuePence, d.currency) })),
        dealsTotal: dealCount.n,
      });
    },
  );

  server.registerTool(
    "create_organization",
    {
      description:
        "Create a new organization. Name is required; everything else optional. Returns the created organization with its UUID. Logs an audit activity. " +
        DUPLICATES_NOTE,
      inputSchema: {
        name: z.string().trim().min(1).max(200),
        domain: z.string().trim().max(200).optional().describe(DOMAIN_INPUT),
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
      const { domain, problem } = readDomain(input.domain);
      if (problem) return textResult(problem);

      const [inserted] = await db
        .insert(organizations)
        .values({
          workspaceId,
          name: input.name,
          domain,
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

      enrichInBackground(workspaceId, inserted.id);
      return textResult({ created: inserted, possibleDuplicates: await similarTo(workspaceId, inserted) });
    },
  );

  server.registerTool(
    "update_organization",
    {
      description:
        "Update an existing organization. Pass only the fields you want to change, and null to clear one. Passing none is an error. Returns the updated row. Logs an audit activity. " +
        DUPLICATES_NOTE,
      inputSchema: {
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(200).optional(),
        domain: z.string().trim().max(200).nullable().optional().describe(DOMAIN_INPUT),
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
      if (changes.domain) {
        const { domain, problem } = readDomain(changes.domain);
        if (problem) return textResult(problem);
        changes.domain = domain;
      }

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

      const renamed = "name" in changes || "domain" in changes;
      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        updated: markOutside(updated, LOOKED_UP),
        ...(renamed && { possibleDuplicates: await similarTo(workspaceId, updated) }),
      });
    },
  );

  server.registerTool(
    "list_organizations",
    {
      description:
        "List organizations with optional filters. No query string required (unlike find_organization). Filters: industry (substring), createdSinceDays. Default limit 50, max 200. total is how many match, however many are returned. Ordered by updated_at desc. Rows carry ownerName (the account owner's display name, null when unowned).",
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
        industry ? contains(organizations.industry, industry) : undefined,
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
      const [{ total }] = await db.select({ total: count() }).from(organizations).where(and(...filters));

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        count: rows.length,
        total,
        organizations: rows.map((row) => markOutside(withOwnerName(row), ["industry"])),
      });
    },
  );
}
