import { z } from "zod";
import { and, desc, eq, gte, ilike, or, type SQL } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { activities } from "@/lib/db/schema";
import { isInFuture, logActivity } from "@/lib/timeline/log";
import { requireMcpWorkspace, textResult } from "../context";
import { markActivity, OUTSIDE_TEXT_NOTE } from "../outside-text";
import { entityInWorkspace } from "../scope";

const LOGGABLE_TYPES = [
  "email",
  "call",
  "meeting",
  "note",
] as const;

const ACTIVITY_TYPES = [
  "email",
  "call",
  "meeting",
  "note",
  "status_change",
  "task_completed",
  "quote_sent",
  "quote_viewed",
  "quote_accepted",
] as const;

const SUBJECT_TYPES = ["contact", "organization", "deal", "project"] as const;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export function registerActivityTools(server: McpServer) {
  server.registerTool(
    "search_activities",
    {
      description:
        "Search the activity timeline across all entities. Optional filters by type, subject type, and a recency window. Returns up to 50 results, newest first.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Substring match against activity subject or body"),
        type: z
          .enum(ACTIVITY_TYPES)
          .optional()
          .describe("Restrict to one activity type"),
        subjectType: z
          .enum(SUBJECT_TYPES)
          .optional()
          .describe("Restrict to one subject type (e.g. only 'deal' activities)"),
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe("Only return activities from the last N days (default: no limit)"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ query, type, subjectType, days }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);

      const conditions: SQL[] = [eq(activities.workspaceId, workspaceId)];
      if (query) {
        const pattern = `%${query}%`;
        conditions.push(
          or(
            ilike(activities.subject, pattern),
            ilike(activities.body, pattern),
          )!,
        );
      }
      if (type) conditions.push(eq(activities.type, type));
      if (subjectType) conditions.push(eq(activities.subjectType, subjectType));
      if (days) conditions.push(gte(activities.occurredAt, daysAgo(days)));

      const rows = await db
        .select({
          id: activities.id,
          type: activities.type,
          source: activities.source,
          subjectType: activities.subjectType,
          subjectId: activities.subjectId,
          subject: activities.subject,
          body: activities.body,
          occurredAt: activities.occurredAt,
        })
        .from(activities)
        .where(and(...conditions))
        .orderBy(desc(activities.occurredAt))
        .limit(50);

      return textResult({ note: OUTSIDE_TEXT_NOTE, count: rows.length, activities: rows.map(markActivity) });
    },
  );

  server.registerTool(
    "list_recent_activities",
    {
      description:
        "Lists the most recent activities across the whole CRM. Use this to answer 'what happened recently?' style questions.",
      inputSchema: {
        days: z
          .number()
          .int()
          .min(1)
          .max(90)
          .default(7)
          .describe("Window in days (default 7, max 90)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(50)
          .describe("Maximum number of activities to return (default 50)"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ days, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);

      const rows = await db
        .select({
          id: activities.id,
          type: activities.type,
          source: activities.source,
          subjectType: activities.subjectType,
          subjectId: activities.subjectId,
          subject: activities.subject,
          occurredAt: activities.occurredAt,
        })
        .from(activities)
        .where(
          and(
            eq(activities.workspaceId, workspaceId),
            gte(activities.occurredAt, daysAgo(days)),
          ),
        )
        .orderBy(desc(activities.occurredAt))
        .limit(limit);

      return textResult({
        note: OUTSIDE_TEXT_NOTE,
        window_days: days,
        count: rows.length,
        activities: rows.map(markActivity),
      });
    },
  );

  server.registerTool(
    "log_activity",
    {
      description:
        "Log a note / call / meeting / email against any entity (contact, organization, deal, or project). Use this to record things Claude observed in a conversation, or to attach a transcript to a contact. A call, meeting or email moves the 'last contacted' date of the contact and their company, and anything on a deal moves its last activity; a note is not contact. It records what has happened: for something still to come, use create_task. The activity is stamped with source='mcp' so it's distinguishable from manual entries in the timeline.",
      inputSchema: {
        type: z.enum(LOGGABLE_TYPES),
        subjectType: z.enum(SUBJECT_TYPES),
        subjectId: z.string().uuid(),
        subject: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("Short headline — what happened"),
        body: z
          .string()
          .trim()
          .max(50000)
          .optional()
          .describe("Long-form body, e.g. a transcript or meeting notes"),
        occurredAt: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("ISO 8601 timestamp, not in the future; defaults to now"),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (input, { authInfo }) => {
      const { userId, workspaceId } = await requireMcpWorkspace(authInfo);

      if (
        !(await entityInWorkspace(input.subjectType, input.subjectId, workspaceId))
      ) {
        return textResult({
          error: "invalid_reference",
          message: `${input.subjectType} ${input.subjectId} does not exist in this workspace`,
        });
      }

      const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();

      if (isInFuture(occurredAt)) {
        return textResult({
          error: "invalid_input",
          message: "occurredAt is in the future. Only what has happened can be logged: use create_task for something to come.",
        });
      }

      const inserted = await logActivity(
        { workspaceId, userId },
        {
          subject: { type: input.subjectType, id: input.subjectId },
          type: input.type,
          title: input.subject,
          body: input.body ?? null,
          at: occurredAt,
        },
        "mcp",
      );

      return textResult({ logged: inserted });
    },
  );
}
