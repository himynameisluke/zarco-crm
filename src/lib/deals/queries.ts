import "server-only";
import { cache } from "react";
import { and, desc, eq, sql } from "drizzle-orm";

import type { DealStage, DealType } from "@/app/(app)/deals/schema";
import { contactName } from "@/lib/crm/names";
import { db } from "@/lib/db";
import { activities, contacts, deals, organizations } from "@/lib/db/schema";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { matchesDeal, parseDealFilters, type FilterContext } from "./filters";

/** A deal as the board, the lists and the reports see it. */
export type DealRow = {
  id: string;
  name: string;
  type: DealType;
  stage: DealStage;
  valuePence: number | null;
  currency: string;
  closeDate: string | null;
  lostReason: string | null;
  leadSource: string | null;
  nextStep: string | null;
  nextStepDate: string | null;
  probability: number | null;
  tags: string[];
  organizationId: string | null;
  organizationName: string | null;
  contactName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  stageChangedAt: Date;
  lastTouchAt: Date;
  createdAt: Date;
};

/**
 * Every deal in the workspace, newest first. Pages filter and add these up in
 * code (lib/deals/filters.ts, lib/reports/metrics.ts) rather than each asking
 * the database its own question, which is how the same figure came out
 * different on different pages. A row is small and a few thousand take
 * milliseconds.
 */
export const getDeals = cache(async (workspaceId: string): Promise<DealRow[]> => {
  const lastActivity = db
    .select({ dealId: activities.subjectId, at: sql<string>`max(${activities.occurredAt})`.as("last_at") })
    .from(activities)
    .where(and(eq(activities.workspaceId, workspaceId), eq(activities.subjectType, "deal")))
    .groupBy(activities.subjectId)
    .as("last_activity");

  const [rows, members] = await Promise.all([
    db
      .select({
        id: deals.id,
        name: deals.name,
        type: deals.type,
        stage: deals.stage,
        valuePence: deals.valuePence,
        currency: deals.currency,
        closeDate: deals.closeDate,
        lostReason: deals.lostReason,
        leadSource: deals.leadSource,
        nextStep: deals.nextStep,
        nextStepDate: deals.nextStepDate,
        probability: deals.probability,
        tags: deals.tags,
        organizationId: deals.organizationId,
        organizationName: organizations.name,
        contactId: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        ownerId: deals.ownerId,
        stageChangedAt: deals.stageChangedAt,
        createdAt: deals.createdAt,
        // Moving it, or adding it, counts as something happening.
        lastTouch: sql<string>`greatest(${deals.createdAt}, ${deals.stageChangedAt}, ${deals.lastActivityAt}, ${lastActivity.at})`,
      })
      .from(deals)
      .leftJoin(organizations, eq(organizations.id, deals.organizationId))
      .leftJoin(contacts, eq(contacts.id, deals.primaryContactId))
      .leftJoin(lastActivity, eq(lastActivity.dealId, deals.id))
      .where(eq(deals.workspaceId, workspaceId))
      .orderBy(desc(deals.createdAt), deals.id),
    getWorkspaceMembers(workspaceId),
  ]);

  const names = new Map(members.map((m) => [m.id, m.name]));
  return rows.map(({ contactId, firstName, lastName, email, lastTouch, ...deal }) => ({
    ...deal,
    contactName: contactId ? contactName({ firstName, lastName, email }) : null,
    ownerName: deal.ownerId ? (names.get(deal.ownerId) ?? "Someone who has left") : null,
    lastTouchAt: new Date(lastTouch),
  }));
});

/** The deals a query string asks for, and the filters as they were understood. */
export async function findDeals(
  workspaceId: string,
  userId: string,
  params: Record<string, string | string[] | undefined>,
) {
  const [all, settings] = await Promise.all([getDeals(workspaceId), getWorkspaceSettings(workspaceId)]);
  const filters = parseDealFilters(params);
  const context: FilterContext = { userId, now: new Date(), staleDays: settings.staleDealDays };
  return { all, deals: all.filter((d) => matchesDeal(d, filters, context)), filters, context };
}
