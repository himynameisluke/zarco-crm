import { z } from "zod";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { db } from "@/lib/db";
import { contacts, emailCampaigns, mailingListMembers, mailingLists, suppressions } from "@/lib/db/schema";
import { campaignCounts } from "@/lib/marketing/campaigns";
import { deliveredCount } from "@/lib/marketing/figures";
import { getResendConnection } from "@/lib/marketing/resend-settings";
import { requireMcpWorkspace, textResult } from "../context";
import { percent } from "../percent";

export function registerMarketingTools(server: McpServer) {
  server.registerTool(
    "list_mailing_lists",
    {
      description:
        "List the mailing lists: name, kind and size. A 'static' list holds people added by hand, and says how many of them have an email address and have not opted out. A 'dynamic' list is a saved filter whose members are worked out when it is used, so it has no count.",
      inputSchema: { limit: z.number().int().min(1).max(200).default(100) },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const lists = await db
        .select({
          id: mailingLists.id,
          name: mailingLists.name,
          description: mailingLists.description,
          kind: mailingLists.kind,
          updatedAt: mailingLists.updatedAt,
        })
        .from(mailingLists)
        .where(eq(mailingLists.workspaceId, workspaceId))
        .orderBy(asc(mailingLists.name))
        .limit(limit);
      const sizes = lists.length
        ? await db
            .select({
              listId: mailingListMembers.listId,
              members: sql<number>`count(*)::int`,
              canBeEmailed: sql<number>`(count(*) filter (where ${contacts.email} is not null and ${suppressions.id} is null))::int`,
            })
            .from(mailingListMembers)
            .innerJoin(contacts, eq(contacts.id, mailingListMembers.contactId))
            .leftJoin(
              suppressions,
              and(eq(suppressions.workspaceId, workspaceId), eq(suppressions.email, sql`lower(${contacts.email})`)),
            )
            .where(
              and(
                eq(mailingListMembers.workspaceId, workspaceId),
                inArray(mailingListMembers.listId, lists.map((l) => l.id)),
              ),
            )
            .groupBy(mailingListMembers.listId)
        : [];
      return textResult({
        count: lists.length,
        lists: lists.map((list) => {
          const size = sizes.find((s) => s.listId === list.id);
          return list.kind === "static"
            ? { ...list, members: size?.members ?? 0, canBeEmailed: size?.canBeEmailed ?? 0 }
            : { ...list, members: null, canBeEmailed: null };
        }),
      });
    },
  );

  server.registerTool(
    "get_campaign_results",
    {
      description:
        "How email campaigns did: how many were sent, opened, clicked, answered, bounced and opted out, with percentages of those that were delivered, or of those sent where percentagesAreOf says so. 'unconfirmed' are sent ones that nobody could vouch for. Pass campaignId for one, or leave it out for the latest. Opens are a rough guide only, because some mail apps hide them and some open everything; clicks and replies say more.",
      inputSchema: {
        campaignId: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(50).default(10),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ campaignId, limit }, { authInfo }) => {
      const { workspaceId } = await requireMcpWorkspace(authInfo);
      const campaigns = await db
        .select({
          id: emailCampaigns.id,
          name: emailCampaigns.name,
          subject: emailCampaigns.subject,
          status: emailCampaigns.status,
          transport: emailCampaigns.transport,
          listName: mailingLists.name,
          tracksOpens: emailCampaigns.trackOpens,
          tracksClicks: emailCampaigns.trackClicks,
          scheduledAt: emailCampaigns.scheduledAt,
          sentAt: emailCampaigns.sentAt,
        })
        .from(emailCampaigns)
        .leftJoin(mailingLists, eq(mailingLists.id, emailCampaigns.listId))
        .where(
          and(eq(emailCampaigns.workspaceId, workspaceId), campaignId ? eq(emailCampaigns.id, campaignId) : undefined),
        )
        .orderBy(desc(sql`coalesce(${emailCampaigns.sentAt}, ${emailCampaigns.createdAt})`))
        .limit(limit);
      if (campaignId && campaigns.length === 0) return textResult({ error: "not_found", id: campaignId });

      // The same figures as on the campaign's own page.
      const [counts, connection] = await Promise.all([
        campaignCounts(campaigns.map((c) => c.id)),
        getResendConnection(workspaceId),
      ]);

      return textResult({
        count: campaigns.length,
        campaigns: campaigns.map(({ transport, ...campaign }) => {
          const found = counts.get(campaign.id);
          if (!found) return { ...campaign, results: null };
          const { total, arrived: _, ...results } = found;
          const delivered = deliveredCount(found, transport, Boolean(connection?.hasWebhook));
          return {
            ...campaign,
            results: {
              recipients: total,
              ...results,
              delivered: delivered.value,
              ...(delivered.isEstimate ? { deliveredIsAnEstimate: "sent, and did not bounce" } : {}),
              // Nobody has told us of any, which is not the same as none.
              ...(delivered.value === null && results.bounced === 0 ? { bounced: null } : {}),
            },
            percentagesAreOf: delivered.word,
            rates: {
              opened: campaign.tracksOpens ? percent(results.opened, delivered.of) : "not tracked",
              clicked: campaign.tracksClicks ? percent(results.clicked, delivered.of) : "not tracked",
              replied: percent(results.replied, delivered.of),
              optedOut: percent(results.optedOut, delivered.of),
              bounced: delivered.value === null && results.bounced === 0 ? "not known" : percent(results.bounced, results.sent),
            },
          };
        }),
      });
    },
  );
}
