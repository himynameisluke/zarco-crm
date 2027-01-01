import { z } from "zod";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import {
  activities,
  authUsers,
  contacts,
  deals,
  organizations,
  projects,
  quotes,
} from "@/lib/db/schema";
import { withOwnerName } from "./owner-name";
import { auditMcpWrite } from "../audit";
import { requireMcpWorkspace, textResult } from "../context";
import { markActivity, markOutside, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { dateInput } from "../inputs";
import { entityInWorkspace } from "../scope";
import { businessDateString } from "@/lib/dates/business";
import { addDays } from "@/lib/dates/calendar";
import { getDeals } from "@/lib/deals/queries";
import { changeDealStage, createDealRecord, type StageResult } from "@/lib/deals/stage";
import { isClosed } from "@/lib/deals/transition";
import { closedBetween, winRate, worth } from "@/lib/reports/metrics";
import { hasEveryWord, matchRank, textOf } from "@/lib/search/match";
import { searchTerms } from "@/lib/search/text";
import {
  planDealUpdate,
  STAGE_VALUES,
  TYPE_VALUES,
  UPDATE_DEAL_INPUT,
} from "./deal-update";
import { formatMoney, MONEY_UNITS_NOTE } from "../money";

/* Every read path returns money twice: `value` for a person to read, `valuePence`
   for arithmetic. See ../money.ts for why the field name alone was not enough. */
function withMoney<T extends { valuePence: number | null; currency?: string | null }>(row: T) {
  return { ...row, value: formatMoney(row.valuePence, row.currency ?? "GBP") };
}

/** What to tell the assistant when a change did not go through. */
function refusal(result: Extract<StageResult, { ok: false }>, id: string) {
  if (result.problem === "gone") return { error: "not_found", id };
  if (result.problem === "invalid") return { error: "invalid", message: result.message };
  return {
    error: "conflict",
    message: `Somebody else has just changed this deal${result.stage ? `, and it is now at ${result.stage}` : ""}. Read it again before changing it.`,
  };
}

export function registerDealTools(server: McpServer) {
  server.registerTool(
    "find_deal",
    {
      description:
        "Search deals by their own or their organization's name, optionally filtered by stage. Returns the 20 best matches, the closest first, with id, name, stage, value, and organization name. total is how many match altogether. " +
        MONEY_UNITS_NOTE,
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Every word has to match, in any order. Capitals, accents and punctuation make no difference."),
        stage: z
          .enum(STAGE_VALUES)
          .optional()
          .describe("Restrict to one pipeline stage"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query, stage }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const terms = searchTerms(query);
      if (!terms) return textResult({ count: 0, total: 0, deals: [] });
      const conditions = [
        eq(deals.workspaceId, workspaceId),
        hasEveryWord(textOf(deals.name, organizations.name), terms),
      ];
      if (stage) conditions.push(eq(deals.stage, stage));

      const rows = await db
        .select({
          id: deals.id,
          name: deals.name,
          type: deals.type,
          stage: deals.stage,
          valuePence: deals.valuePence,
          currency: deals.currency,
          closeDate: deals.closeDate,
          organizationName: organizations.name,
          total: sql<number>`count(*) over ()::int`,
        })
        .from(deals)
        .leftJoin(
          organizations,
          and(
            eq(deals.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(...conditions))
        .orderBy(matchRank(deals.name, terms), desc(deals.updatedAt))
        .limit(20);
      return textResult({
        count: rows.length,
        total: rows[0]?.total ?? 0,
        deals: rows.map(({ total: _, ...deal }) => withMoney(deal)),
      });
    },
  );

  server.registerTool(
    "get_deal",
    {
      description:
        "Get a deal with organization, primary contact, last 20 activities, projects, and quotes. Use this when you need the full picture for follow-up actions. " +
        MONEY_UNITS_NOTE,
      inputSchema: {
        id: z.string().uuid().describe("Deal UUID"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);

      const [deal] = await db
        .select({
          id: deals.id,
          name: deals.name,
          type: deals.type,
          stage: deals.stage,
          valuePence: deals.valuePence,
          currency: deals.currency,
          closeDate: deals.closeDate,
          lostReason: deals.lostReason,
          stageChangedAt: deals.stageChangedAt,
          createdAt: deals.createdAt,
          updatedAt: deals.updatedAt,
          organizationId: deals.organizationId,
          organizationName: organizations.name,
          primaryContactId: deals.primaryContactId,
        })
        .from(deals)
        .leftJoin(
          organizations,
          and(
            eq(deals.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .where(and(eq(deals.id, id), eq(deals.workspaceId, workspaceId)))
        .limit(1);

      if (!deal) {
        return textResult({ error: "not_found", id });
      }

      const [primaryContact, dealActivities, dealProjects, dealQuotes] =
        await Promise.all([
          deal.primaryContactId
            ? db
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
                    eq(contacts.id, deal.primaryContactId),
                    eq(contacts.workspaceId, workspaceId),
                  ),
                )
                .limit(1)
                .then((rows) => rows[0] ?? null)
            : Promise.resolve(null),
          db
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
                eq(activities.subjectType, "deal"),
                eq(activities.subjectId, id),
              ),
            )
            .orderBy(desc(activities.occurredAt))
            .limit(20),
          db
            .select({
              id: projects.id,
              name: projects.name,
              status: projects.status,
              startDate: projects.startDate,
              endDate: projects.endDate,
            })
            .from(projects)
            .where(
              and(eq(projects.workspaceId, workspaceId), eq(projects.dealId, id)),
            )
            .orderBy(desc(projects.updatedAt)),
          db
            .select({
              id: quotes.id,
              quoteNumber: quotes.quoteNumber,
              status: quotes.status,
              totalPence: quotes.totalPence,
              currency: quotes.currency,
              validUntil: quotes.validUntil,
              sentAt: quotes.sentAt,
              acceptedAt: quotes.acceptedAt,
            })
            .from(quotes)
            .where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.dealId, id)))
            .orderBy(desc(quotes.createdAt)),
        ]);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        // A customer who turns a quote down says why, and that becomes the reason.
        deal: markOutside(withMoney(deal), ["lostReason"]),
        primary_contact: primaryContact,
        activities: dealActivities.map(markActivity),
        projects: dealProjects,
        quotes: dealQuotes,
      });
    },
  );

  server.registerTool(
    "create_deal",
    {
      description:
        "Create a new deal. Name is required; everything else optional. valuePence is in integer pence (e.g. £15,000 = 1500000). Stage defaults to 'lead', type to 'sale'. Logs an audit activity.",
      inputSchema: {
        name: z.string().trim().min(1).max(200),
        type: z.enum(TYPE_VALUES).default("sale"),
        stage: z.enum(STAGE_VALUES).default("lead"),
        valuePence: z.number().int().min(0).max(1_000_000_000_00).optional(),
        currency: z.string().trim().length(3).default("GBP"),
        closeDate: dateInput.optional(),
        organizationId: z.string().uuid().optional(),
        primaryContactId: z.string().uuid().optional(),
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
      if (
        input.primaryContactId &&
        !(await entityInWorkspace("contact", input.primaryContactId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: "primaryContactId does not exist in this workspace",
        });
      }

      const { stage, closeDate, name, type, valuePence, currency, organizationId, primaryContactId } = input;
      const result = await createDealRecord({
        workspaceId,
        userId,
        source: "mcp",
        move: { to: stage, closeDate },
        values: { name, type, valuePence, currency, organizationId, primaryContactId, ownerId: userId },
      });
      if (!result.ok) return textResult({ error: "invalid", message: result.message });
      const inserted = result.deal;

      await auditMcpWrite({
        workspaceId,
        type: "note",
        subjectType: "deal",
        subjectId: inserted.id,
        subject: `Created deal ${inserted.name}`,
        body: `Stage: ${inserted.stage} · Type: ${inserted.type}`,
        userId,
      });

      return textResult({ created: inserted });
    },
  );

  server.registerTool(
    "update_deal_stage",
    {
      description:
        "Move a deal to a different pipeline stage. Optionally include a `reason` string (e.g. 'they went with a competitor') which goes on the timeline, and is kept as the reason lost when the stage is 'lost'. Winning or losing a deal dates it today; to give another day, use update_deal with a closeDate. Returns a conflict if somebody has just moved the deal.",
      inputSchema: {
        id: z.string().uuid(),
        stage: z.enum(STAGE_VALUES),
        reason: z.string().trim().max(2000).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, stage, reason }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const [before] = await db
        .select({ stage: deals.stage })
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.workspaceId, workspaceId)))
        .limit(1);

      if (!before) {
        return textResult({ error: "not_found", id });
      }

      if (before.stage === stage) {
        return textResult({ unchanged: { id, stage } });
      }

      const result = await changeDealStage({
        workspaceId,
        userId,
        source: "mcp",
        dealId: id,
        from: before.stage,
        move: { to: stage, lostReason: reason },
        note: reason,
      });
      if (!result.ok) return textResult(refusal(result, id));
      const updated = result.deal;

      return textResult({ note: OUTSIDE_TEXT_NOTE, updated: markOutside(updated, ["lostReason"]) });
    },
  );

  server.registerTool(
    "update_deal",
    {
      description:
        "Update an existing deal's editable fields, including stage. Pass only what you want to change — anything omitted is left alone. Providing no editable fields is an error. For a stage move with an audit reason, prefer update_deal_stage.",
      inputSchema: UPDATE_DEAL_INPUT,
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id, ...patch }, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      const plan = planDealUpdate(patch);
      if ("error" in plan) return textResult(plan);

      if (
        patch.organizationId &&
        !(await entityInWorkspace("organization", patch.organizationId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: "organizationId does not exist in this workspace",
        });
      }
      if (
        patch.primaryContactId &&
        !(await entityInWorkspace("contact", patch.primaryContactId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: "primaryContactId does not exist in this workspace",
        });
      }

      const [before] = await db
        .select({ stage: deals.stage })
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.workspaceId, workspaceId)))
        .limit(1);
      if (!before) return textResult({ error: "not_found", id });

      const moving = plan.stageMove !== null && plan.stageMove !== before.stage;
      if (!moving && plan.changedFields.length === 0) {
        // Only a same-stage "move" was requested; touching the row would
        // recreate the phantom update this handler exists to prevent.
        return textResult({ unchanged: { id, stage: before.stage } });
      }

      const { stage, closeDate, ...set } = patch;
      const result = await changeDealStage({
        workspaceId,
        userId,
        source: "mcp",
        dealId: id,
        from: before.stage,
        move: { to: stage ?? before.stage, closeDate },
        set,
      });
      if (!result.ok) return textResult(refusal(result, id));
      const updated = result.deal;

      if (plan.changedFields.length > 0) {
        await auditMcpWrite({
          workspaceId,
          type: "note",
          subjectType: "deal",
          subjectId: id,
          subject: `Updated deal ${updated.name}`,
          body: `Changed: ${plan.changedFields.join(", ")}`,
          userId,
        });
      }

      return textResult({ note: OUTSIDE_TEXT_NOTE, updated: markOutside(updated, ["lostReason"]) });
    },
  );

  server.registerTool(
    "list_deals",
    {
      description:
        "List deals with optional filters. No query string required — use this to scan the whole pipeline (unlike find_deal). Filters: stage, type, createdSinceDays (e.g. 7 = last week). Default limit 50, max 200. Ordered by updated_at desc. Rows carry ownerName (the deal owner's display name, null when unowned). " +
        MONEY_UNITS_NOTE,
      inputSchema: {
        stage: z.enum(STAGE_VALUES).optional(),
        type: z.enum(TYPE_VALUES).optional(),
        createdSinceDays: z.number().int().min(1).max(365).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ stage, type, createdSinceDays, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const filters = [
        eq(deals.workspaceId, workspaceId),
        stage ? eq(deals.stage, stage) : undefined,
        type ? eq(deals.type, type) : undefined,
        createdSinceDays
          ? gte(
              deals.createdAt,
              new Date(Date.now() - createdSinceDays * 24 * 60 * 60 * 1000),
            )
          : undefined,
      ].filter(Boolean) as Parameters<typeof and>[number][];

      const rows = await db
        .select({
          id: deals.id,
          name: deals.name,
          type: deals.type,
          stage: deals.stage,
          valuePence: deals.valuePence,
          currency: deals.currency,
          closeDate: deals.closeDate,
          organizationId: deals.organizationId,
          organizationName: organizations.name,
          primaryContactId: deals.primaryContactId,
          createdAt: deals.createdAt,
          updatedAt: deals.updatedAt,
          ownerEmail: authUsers.email,
        })
        .from(deals)
        .leftJoin(
          organizations,
          and(
            eq(deals.organizationId, organizations.id),
            eq(organizations.workspaceId, workspaceId),
          ),
        )
        .leftJoin(authUsers, eq(deals.ownerId, authUsers.id))
        .where(and(...filters))
        .orderBy(desc(deals.updatedAt))
        .limit(limit);

      return textResult({
        count: rows.length,
        deals: rows.map((row) => withMoney(withOwnerName(row))),
      });
    },
  );

  server.registerTool(
    "get_pipeline_summary",
    {
      description:
        "Single-call snapshot of the deal pipeline: total open value, weighted forecast (each open deal by its own probability when somebody has set one, otherwise by its stage), counts + values per stage, won/lost ratios over the last 90 days by the day each deal closed. Deals in pounds only: use list_deals for deals in other currencies. Use this to answer 'how's my pipeline?' style questions in one round-trip instead of fishing through find_deal, and prefer it over summing list_deals rows yourself — the totals here are already computed and already formatted. " +
        MONEY_UNITS_NOTE,
      inputSchema: {},
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (_input, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      // The same figures as Home and Reports, from the same functions.
      const pounds = (await getDeals(workspaceId)).filter((d) => d.currency === "GBP");
      const open = worth(pounds.filter((d) => !isClosed(d.stage)));
      const byStage: Record<string, { count: number; valuePence: number }> = {};
      for (const stage of STAGE_VALUES) {
        const { count, valuePence } = worth(pounds.filter((d) => d.stage === stage));
        if (count > 0) byStage[stage] = { count, valuePence };
      }

      const today = businessDateString();
      const last90 = { from: addDays(today, -89), to: today };
      const won = closedBetween(pounds, last90, "won").length;
      const lost = closedBetween(pounds, last90, "lost").length;

      return textResult({
        pipeline: {
          // Formatted first: these are the figures meant to reach a person, already
          // totalled here so nobody downstream has to sum rows or divide by 100.
          openValue: formatMoney(open.valuePence),
          weightedForecast: formatMoney(open.weightedPence),
          openValuePence: open.valuePence,
          openCount: open.count,
          weightedForecastPence: open.weightedPence,
          currency: "GBP",
        },
        byStage: Object.fromEntries(
          Object.entries(byStage).map(([stage, s]) => [
            stage,
            { ...s, value: formatMoney(s.valuePence) },
          ]),
        ),
        last90Days: { won, lost, winRate: winRate(won, lost) },
      });
    },
  );
}
