import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { organizations, workspaces } from "@/lib/db/schema";
import { STALE_ERROR } from "@/lib/forms";
import { getIntegrationSecret, setIntegrationStatus } from "@/lib/integrations/store";

import { getCompany, isBadKey, lookUpCompany } from "./companies-house";
import { lookUpDns } from "./dns";
import { domainKind } from "./domain";
import { lookUpNews } from "./news";
import { lookUpRegistration } from "./registration";
import { FetchProblem } from "./safe-fetch";
import {
  candidateKey,
  currentFacts,
  dismissalKey,
  domainOf,
  fillBlanks,
  suggestions,
  type CompanyFields,
} from "./suggestions";
import { readEnrichment, type CompaniesHouseFacts, type Enrichment, type Finding } from "./types";
import { lookUpWebsite } from "./website";

/** Everything together has to finish while somebody is watching a spinner. */
const BUDGET_MS = 28_000;

const COMPANY = {
  name: organizations.name,
  domain: organizations.domain,
  website: organizations.website,
  industry: organizations.industry,
  phone: organizations.phone,
  addressLine: organizations.addressLine,
  city: organizations.city,
  postcode: organizations.postcode,
  country: organizations.country,
  linkedinUrl: organizations.linkedinUrl,
  description: organizations.description,
  logoUrl: organizations.logoUrl,
  companyNumber: organizations.companyNumber,
};

export type LookupCompany = CompanyFields & { name: string };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const mine = (workspaceId: string, id: string) => and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId));

/**
 * Looks a company up everywhere and saves what was found: blank fields are
 * filled, and the rest is kept for the page to show. Safe to run twice, or
 * twice at once. Returns false if the company has gone.
 *
 * `automatic` is for lookups nobody asked for. They leave the demo workspace
 * and companies with no domain alone.
 */
export async function enrichOrganization(
  workspaceId: string,
  organizationId: string,
  { automatic = false }: { automatic?: boolean } = {},
): Promise<boolean> {
  const [row] = await db
    .select({ ...COMPANY, enrichment: organizations.enrichment, workspaceType: workspaces.type })
    .from(organizations)
    .innerJoin(workspaces, eq(workspaces.id, organizations.workspaceId))
    .where(mine(workspaceId, organizationId))
    .limit(1);
  if (!row) return false;
  const { enrichment, workspaceType, ...company } = row;
  if (automatic && (workspaceType === "demo" || !domainOf(company))) return true;

  const key = await getIntegrationSecret(workspaceId, "companies_house");
  const found = await gather(company, currentFacts(company, readEnrichment(enrichment)), { key, workspaceId });
  return save(workspaceId, organizationId, company, found, { automatic });
}

/** Asks every source at once. One that fails keeps what it said last time. */
async function gather(
  company: LookupCompany,
  before: Enrichment,
  { key, workspaceId }: { key: string | null; workspaceId: string },
): Promise<Enrichment> {
  const signal = AbortSignal.timeout(BUDGET_MS);
  const domain = domainOf(company);
  const kind = domain ? domainKind(domain) : null;
  const facts: Enrichment = { domain };

  const website =
    domain && kind !== "free-email" ? settle(before.website, lookUpWebsite(company.website || domain, { signal })) : undefined;
  // The website often gives the company number, so this waits for it.
  const register = key
    ? settle(
        before.companiesHouse,
        Promise.resolve(website).then((site) => {
          const page = site?.data?.state === "live" ? site.data : null;
          if (!company.companyNumber && !isInUk(company, page?.address?.country)) return null;
          const clues = { ...company, website: page && { name: page.name, companyNumber: page.companyNumber, postcode: page.address?.postcode ?? null } };
          return withKeyStatus(workspaceId, () => lookUpCompany(key, clues, signal));
        }),
      )
    : undefined;

  const [site, dns, registration, companiesHouse, news] = await Promise.all([
    website,
    domain && kind === "own" ? settle(before.dns, lookUpDns(domain)) : undefined,
    domain && kind === "own" ? settle(before.registration, lookUpRegistration(domain, signal)) : undefined,
    register,
    settle(before.news, lookUpNews({ name: company.name, domain, city: company.city, industry: company.industry }, signal)),
  ]);
  if (site) facts.website = site;
  if (dns) facts.dns = dns;
  if (registration) facts.registration = registration;
  if (companiesHouse) facts.companiesHouse = companiesHouse;
  if (news) facts.news = news;
  return facts;
}

/** Asks Companies House, and records on the settings page whether it still accepts our key. */
export async function withKeyStatus<T>(workspaceId: string, ask: () => Promise<T>): Promise<T> {
  try {
    const answer = await ask();
    await setIntegrationStatus(workspaceId, "companies_house", "connected");
    return answer;
  } catch (error) {
    if (!isBadKey(error)) throw error;
    await setIntegrationStatus(workspaceId, "companies_house", "error", "Companies House does not accept this key any more. Enter a new one.");
    throw new FetchProblem("status", "Companies House does not accept our key. An admin can change it in Settings");
  }
}

/** Companies House only knows UK companies, and asking about others finds namesakes. */
function isInUk(company: LookupCompany, websiteCountry: string | null | undefined): boolean {
  const country = (company.country || websiteCountry || "").trim().toLowerCase();
  return !country || /^(uk|u\.k\.|gb|great britain|united kingdom|england|scotland|wales|northern ireland)\b/.test(country);
}

async function settle<T>(before: Finding<T> | undefined, work: Promise<T | null>): Promise<Finding<T>> {
  try {
    return { at: new Date().toISOString(), data: await work };
  } catch (error) {
    if (!(error instanceof FetchProblem)) console.error("company lookup failed", error);
    const problem = error instanceof FetchProblem ? error.message : "Something went wrong on our side";
    return { at: before?.at ?? null, data: before?.data ?? null, problem };
  }
}

/** Saves what was found against the company as it is now, which may not be as it was when we started. */
async function save(
  workspaceId: string,
  organizationId: string,
  looked: LookupCompany,
  found: Enrichment,
  { automatic }: { automatic: boolean },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const now = await lockCompany(tx, workspaceId, organizationId);
    if (!now) return false;
    const { filled, dismissed } = readEnrichment(now.enrichment);
    // Somebody corrected the name or website while we were reading the old one.
    const facts = currentFacts(now.company, {
      ...found,
      ...(looked.name === now.company.name ? {} : { news: undefined, companiesHouse: undefined }),
      filled,
      dismissed,
    });
    await write(tx, organizationId, now.company, facts, { automatic });
    return true;
  });
}

async function lockCompany(tx: Tx, workspaceId: string, organizationId: string) {
  const [row] = await tx
    .select({ ...COMPANY, enrichment: organizations.enrichment })
    .from(organizations)
    .where(mine(workspaceId, organizationId))
    .for("update");
  if (!row) return null;
  const { enrichment, ...company } = row;
  return { company: company as LookupCompany, enrichment };
}

async function write(
  tx: Tx,
  organizationId: string,
  company: LookupCompany,
  facts: Enrichment,
  { automatic = false }: { automatic?: boolean } = {},
) {
  const { changes, filled } = fillBlanks(company, facts);
  await tx
    .update(organizations)
    .set({
      ...changes,
      enrichment: { ...facts, filled },
      enrichedAt: new Date(),
      // Only when somebody asked and a field changed. Nobody edited a company
      // that was looked up by itself, and an open form goes by this to tell
      // whether a colleague has (see keepLookedUp).
      ...(!automatic && Object.keys(changes).length > 0 ? { updatedAt: new Date() } : {}),
    })
    .where(eq(organizations.id, organizationId));
}

/**
 * Somebody said which register entry is this company. Returns a message if it
 * could not be done.
 */
export async function confirmRegisteredCompany(workspaceId: string, organizationId: string, number: string): Promise<string | null> {
  const key = await getIntegrationSecret(workspaceId, "companies_house");
  if (!key) return "Companies House is not connected. An admin can add a key in Settings, Connections.";
  let profile;
  try {
    profile = await withKeyStatus(workspaceId, () => getCompany(key, number));
  } catch (error) {
    return error instanceof FetchProblem ? `${error.message}.` : "That did not work. Try again.";
  }
  if (!profile) return "Companies House has no company with that number.";
  const data: CompaniesHouseFacts = { match: "matched", how: "number", profile };

  return change(workspaceId, organizationId, async (tx, company, facts) => {
    if (company.companyNumber?.trim()) return "Somebody has given it a company number already. Reload the page to see it.";
    // Choosing it is the same as typing its number.
    await write(tx, organizationId, company, {
      ...facts,
      companiesHouse: { at: new Date().toISOString(), data },
      filled: { ...facts.filled, companyNumber: undefined },
    });
    return null;
  });
}

/** None of the possible register entries is this company, so do not offer them again. */
export async function refuseRegisteredCompanies(workspaceId: string, organizationId: string): Promise<string | null> {
  return change(workspaceId, organizationId, async (tx, _, facts) => {
    const found = facts.companiesHouse?.data;
    if (found?.match !== "unsure") return null;
    return dismiss(tx, organizationId, facts, found.candidates.map((c) => candidateKey(c.number)));
  });
}

/**
 * Takes a suggestion, or turns it down. What to write is worked out again
 * here. `current` is what the person was shown they had, so that a colleague's
 * newer value is not replaced by somebody who never saw it.
 */
export async function answerSuggestion(
  workspaceId: string,
  organizationId: string,
  { field, value, current, use }: { field: string; value: string; current: string; use: boolean },
): Promise<string | null> {
  return change(workspaceId, organizationId, async (tx, company, facts) => {
    const found = suggestions(company, facts).find((s) => s.field === field && s.value === value);
    if (!found) return "That has changed since you opened the page. Reload it and look again.";
    if (!use) return dismiss(tx, organizationId, facts, [dismissalKey(found)]);
    if (found.current !== current) return STALE_ERROR;
    await tx
      .update(organizations)
      .set({ ...found.changes, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));
    return null;
  });
}

async function change(
  workspaceId: string,
  organizationId: string,
  work: (tx: Tx, company: LookupCompany, facts: Enrichment) => Promise<string | null>,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const now = await lockCompany(tx, workspaceId, organizationId);
    if (!now) return "That company no longer exists.";
    return work(tx, now.company, currentFacts(now.company, readEnrichment(now.enrichment)));
  });
}

async function dismiss(tx: Tx, organizationId: string, facts: Enrichment, keys: string[]) {
  const dismissed = [...new Set([...(facts.dismissed ?? []), ...keys])].slice(-100);
  await tx.update(organizations).set({ enrichment: { ...facts, dismissed } }).where(eq(organizations.id, organizationId));
  return null;
}

/** A company made this recently is probably still being looked up. */
const JUST_MADE_MS = 60_000;

/** What the page needs: the company, and the facts that are still about it. */
export async function getCompanyFacts(workspaceId: string, organizationId: string) {
  const [row] = await db
    .select({ ...COMPANY, enrichment: organizations.enrichment, enrichedAt: organizations.enrichedAt, createdAt: organizations.createdAt })
    .from(organizations)
    .where(mine(workspaceId, organizationId))
    .limit(1);
  if (!row) return null;
  const { enrichment, enrichedAt, createdAt, ...company } = row;
  return {
    company,
    facts: currentFacts(company, readEnrichment(enrichment)),
    enrichedAt,
    justMade: Date.now() - createdAt.getTime() < JUST_MADE_MS,
  };
}

/** When a company was last looked up, to tell a waiting page that it is done. */
export async function lastLookedUp(workspaceId: string, organizationId: string): Promise<Date | null> {
  const [row] = await db
    .select({ enrichedAt: organizations.enrichedAt })
    .from(organizations)
    .where(mine(workspaceId, organizationId))
    .limit(1);
  return row?.enrichedAt ?? null;
}
