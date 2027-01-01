"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { isUuid } from "@/lib/ids";
import { rateLimit } from "@/lib/rate-limit";
import { requireCurrentWorkspace, type CurrentWorkspace } from "@/lib/workspace/current";

import { findCompanies, registeredValues, type FoundCompanies } from "./find";
import { answerSuggestion, confirmRegisteredCompany, enrichOrganization, lastLookedUp, refuseRegisteredCompanies } from "./lookup";
import type { CompanyValues } from "./values";

type Result = { error?: string };

const GONE = "That company no longer exists.";

/** Many lookups by one person in a short time is a script or a stuck key. */
async function tooMany(workspace: CurrentWorkspace): Promise<string | null> {
  const { ok, retryAfter } = await rateLimit(`lookups:${workspace.userId}`, { limit: 60, windowSeconds: 600 });
  return ok ? null : `That is a lot of lookups. Try again in ${Math.ceil(retryAfter / 60)} min.`;
}

/**
 * Starts looking a company up and answers at once. The work takes up to half a
 * minute, and the next thing somebody does on the page should not wait for it.
 * The page asks `lookupFinished` until it is done.
 */
export async function startLookup(organizationId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId)) return { error: GONE };
  const error = await tooMany(workspace);
  if (error) return { error };
  after(async () => {
    try {
      await enrichOrganization(workspace.id, organizationId);
    } catch (e) {
      console.error("company lookup failed", e);
    }
  });
  return {};
}

/** Whether a company has been looked up since `previous`, the time the page was showing. */
export async function lookupFinished(organizationId: string, previous: string | null): Promise<boolean> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId)) return true;
  const at = await lastLookedUp(workspace.id, organizationId);
  return (at?.toISOString() ?? null) !== previous;
}

const answerSchema = z.object({ field: z.string().max(40), value: z.string().max(2000), current: z.string().max(5000) });

export async function applySuggestion(organizationId: string, suggestion: z.infer<typeof answerSchema>): Promise<Result> {
  return answer(organizationId, suggestion, true);
}

export async function ignoreSuggestion(organizationId: string, suggestion: z.infer<typeof answerSchema>): Promise<Result> {
  return answer(organizationId, suggestion, false);
}

async function answer(organizationId: string, suggestion: unknown, use: boolean): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  const parsed = answerSchema.safeParse(suggestion);
  if (!isUuid(organizationId) || !parsed.success) return { error: GONE };
  return done(organizationId, await answerSuggestion(workspace.id, organizationId, { ...parsed.data, use }));
}

export async function chooseRegisteredCompany(organizationId: string, number: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId) || !/^[A-Z0-9]{8}$/.test(number)) return { error: GONE };
  const error = await tooMany(workspace);
  if (error) return { error };
  return done(organizationId, await confirmRegisteredCompany(workspace.id, organizationId, number));
}

export async function noRegisteredCompany(organizationId: string): Promise<Result> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(organizationId)) return { error: GONE };
  return done(organizationId, await refuseRegisteredCompanies(workspace.id, organizationId));
}

function done(organizationId: string, error: string | null): Result {
  if (error) return { error };
  revalidatePath(`/organizations/${organizationId}`);
  return {};
}

/** Companies that match a name or a web address, for a new company form. */
export async function searchForCompany(query: string): Promise<FoundCompanies | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  const error = await tooMany(workspace);
  if (error) return { error };
  return findCompanies(workspace.id, String(query).slice(0, 200));
}

/** What Companies House has to fill in for the one somebody picked. */
export async function fetchRegisteredValues(number: string): Promise<CompanyValues | { error: string }> {
  const workspace = await requireCurrentWorkspace();
  if (!/^[A-Z0-9]{8}$/.test(String(number))) return { error: "Choose a company from the list." };
  const error = await tooMany(workspace);
  if (error) return { error };
  return registeredValues(workspace.id, number);
}
