import "server-only";
import { and, eq, inArray, or, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { getIntegrationSecret } from "@/lib/integrations/store";

import { asCandidate, getCompany, rankCandidates, searchCompanies } from "./companies-house";
import { domainKind, toDomain } from "./domain";
import { withKeyStatus } from "./lookup";
import { FetchProblem } from "./safe-fetch";
import type { CompanyCandidate } from "./types";
import { valuesFromRegister, valuesFromWebsite, type CompanyValues } from "./values";
import { lookUpWebsite } from "./website";

// Finds a real company from a name or a web address, before it is in the CRM.

type Existing = { id: string; name: string };

export type FoundCompanies = {
  /** What the web address says, when one was typed and it answered. */
  website: { values: CompanyValues; existing: Existing | null } | null;
  registered: (CompanyCandidate & { existing: Existing | null })[];
  /** What could not be done, in words. */
  notes: string[];
};

export async function findCompanies(workspaceId: string, query: string): Promise<FoundCompanies> {
  const typed = query.trim();
  const domain = typed.includes(".") ? toDomain(typed) : null;
  const notes: string[] = [];
  if (!typed) return { website: null, registered: [], notes };

  const website = domain ? await readSite(typed, domain, notes) : null;
  const registered = await findRegistered(workspaceId, domain ? (website?.name ?? null) : typed, website?.companyNumber ?? null, notes);
  if (!website && registered.length === 0 && notes.length === 0) {
    notes.push(`Nothing was found for “${typed}”. Check the spelling, or fill the form in by hand.`);
  }

  const existing = await alreadyHere(workspaceId, website?.domain ?? domain, registered.map((c) => c.number));
  const match = (number: string | null, site: string | null) =>
    existing.find((e) => (number && e.companyNumber === number) || (site && toDomain(e.domain) === site)) ?? null;
  const brief = (e: Existing | null) => e && { id: e.id, name: e.name };
  return {
    website: website && { values: website, existing: brief(match(website.companyNumber, website.domain)) },
    registered: registered.map((c) => ({ ...c, existing: brief(match(c.number, null)) })),
    notes,
  };
}

async function readSite(address: string, domain: string, notes: string[]): Promise<CompanyValues | null> {
  const kind = domainKind(domain);
  if (kind === "free-email" || kind === "social") {
    notes.push(`${domain} does not belong to one company. Search by the company’s name instead.`);
    return null;
  }
  try {
    const site = await lookUpWebsite(address, { signal: AbortSignal.timeout(15_000) });
    if (site.state === "live") return valuesFromWebsite(site, domain);
    notes.push(
      site.state === "parked" ? `Nobody is using ${domain} yet: the page there is offering the name for sale.` : `There is no finished website at ${domain} yet.`,
    );
  } catch (error) {
    notes.push(problemWords(error));
  }
  return null;
}

async function findRegistered(
  workspaceId: string,
  name: string | null,
  number: string | null,
  notes: string[],
): Promise<CompanyCandidate[]> {
  if (!name && !number) return [];
  const key = await getIntegrationSecret(workspaceId, "companies_house");
  if (!key) {
    notes.push("Companies House is not connected, so registered companies cannot be searched. An admin can add a key in Settings, Connections.");
    return [];
  }
  try {
    return await withKeyStatus(workspaceId, async () => {
      // The number printed on their website says which one it is.
      const printed = number ? await getCompany(key, number) : null;
      if (printed) return [asCandidate(printed)];
      return name ? rankCandidates(name, await searchCompanies(key, name, 30)).slice(0, 8) : [];
    });
  } catch (error) {
    notes.push(`Companies House: ${problemWords(error)}`);
    return [];
  }
}

export async function registeredValues(workspaceId: string, number: string): Promise<CompanyValues | { error: string }> {
  const key = await getIntegrationSecret(workspaceId, "companies_house");
  if (!key) return { error: "Companies House is not connected any more." };
  try {
    const profile = await withKeyStatus(workspaceId, () => getCompany(key, number));
    return profile ? valuesFromRegister(profile) : { error: "Companies House has no company with that number." };
  } catch (error) {
    return { error: problemWords(error) };
  }
}

function problemWords(error: unknown): string {
  if (error instanceof FetchProblem) return `${error.message}.`;
  console.error("finding a company failed", error);
  return "Something went wrong on our side. Try again.";
}

/** Companies already in the CRM with the same domain or number, so nobody adds one twice. */
async function alreadyHere(workspaceId: string, domain: string | null, numbers: string[]) {
  const same: SQL[] = [];
  if (domain) same.push(inArray(organizations.domain, [domain, `www.${domain}`]));
  if (numbers.length > 0) same.push(inArray(organizations.companyNumber, numbers));
  if (same.length === 0) return [];
  return db
    .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, companyNumber: organizations.companyNumber })
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), or(...same)))
    .limit(20);
}
