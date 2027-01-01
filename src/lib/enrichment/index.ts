import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { after } from "next/server";
import { and, asc, eq, exists, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { integrations, organizations, workspaces } from "@/lib/db/schema";
import type { Job } from "@/lib/jobs/types";

import { enrichOrganization } from "./lookup";

/**
 * Looks a new company up once the page has been sent, so nobody waits for it.
 * Call it after creating a company; it never throws. If it does not get to
 * run, the job below finds the company later.
 */
export function enrichInBackground(workspaceId: string, organizationId: string): void {
  const work = () => lookUpQuietly(workspaceId, organizationId);
  try {
    after(work);
  } catch {
    // Not called from a request. The job finds it instead.
  }
}

async function lookUpQuietly(workspaceId: string, organizationId: string) {
  try {
    await enrichOrganization(workspaceId, organizationId, { automatic: true });
  } catch (error) {
    console.error("background company lookup failed", error);
  }
}

const REFRESH_DAYS = 30;
const PER_RUN = 6;
const PAUSE_MS = 3_000;
/** Email and licence syncs share the same request, so leave them time. */
const RUN_MS = 60_000;

/** Looked up before somebody entered a Companies House key. */
const missedCompaniesHouse = and(
  sql`${organizations.enrichment}->'companiesHouse' is null`,
  lt(organizations.enrichedAt, sql`now() - interval '1 hour'`),
  exists(
    db
      .select({ id: integrations.id })
      .from(integrations)
      .where(
        and(
          eq(integrations.workspaceId, organizations.workspaceId),
          eq(integrations.provider, "companies_house"),
          eq(integrations.status, "connected"),
          isNotNull(integrations.secretEnc),
        ),
      ),
  ),
);

/** Looks up companies that never have been, then the ones looked up longest ago. */
export const companyFactsJob: Job = {
  name: "company-facts",
  description: "Looks up companies on the public web, a few at a time",
  everyMinutes: 15,
  async run({ hasTime }) {
    const stopAt = Date.now() + RUN_MS;
    const due = await db
      .select({ id: organizations.id, workspaceId: organizations.workspaceId })
      .from(organizations)
      .innerJoin(workspaces, eq(workspaces.id, organizations.workspaceId))
      .where(
        and(
          eq(workspaces.type, "real"),
          or(isNotNull(organizations.domain), isNotNull(organizations.website)),
          or(
            isNull(organizations.enrichedAt),
            lt(organizations.enrichedAt, sql`now() - make_interval(days => ${REFRESH_DAYS})`),
            missedCompaniesHouse,
          ),
          // A company made a moment ago is being looked up already.
          lt(organizations.createdAt, sql`now() - interval '5 minutes'`),
        ),
      )
      .orderBy(sql`${organizations.enrichedAt} asc nulls first`, asc(organizations.createdAt))
      .limit(PER_RUN);

    let lookedUp = 0;
    for (const company of due) {
      if (!hasTime() || Date.now() > stopAt) break;
      if (lookedUp > 0) await sleep(PAUSE_MS);
      await lookUpQuietly(company.workspaceId, company.id);
      // Counts as done even if it failed or had nothing to go on. Otherwise one
      // company that always fails would be first in the queue for ever.
      await db
        .update(organizations)
        .set({ enrichedAt: new Date() })
        .where(and(eq(organizations.id, company.id), or(isNull(organizations.enrichedAt), lt(organizations.enrichedAt, sql`now() - interval '1 day'`))));
      lookedUp++;
    }
    return { lookedUp, left: due.length - lookedUp };
  },
};
