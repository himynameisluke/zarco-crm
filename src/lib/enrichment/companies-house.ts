import "server-only";

import { addressLine } from "./address";
import { nameMatch, tidyCase, tidyPerson } from "./company-name";
import { industryFromSic } from "./industry";
import { politely } from "./polite";
import { askProviderJson, PROVIDERS } from "./provider";
import { FetchProblem } from "./safe-fetch";
import { sicWords } from "./sic-codes";
import type { CompaniesHouseFacts, CompaniesHouseProfile, CompanyCandidate, PostalAddress } from "./types";
import { cleanText, countryName, normaliseCompanyNumber } from "./website-read";

// Companies House public data API.
// https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api/reference

type ApiAddress = Partial<
  Record<"premises" | "address_line_1" | "address_line_2" | "locality" | "region" | "postal_code" | "country", string>
>;

type ApiCompany = {
  company_name?: string;
  company_number?: string;
  company_status?: string;
  company_status_detail?: string;
  date_of_creation?: string;
  date_of_cessation?: string;
  registered_office_address?: ApiAddress;
  registered_office_is_in_dispute?: boolean;
  undeliverable_registered_office_address?: boolean;
  sic_codes?: string[];
  accounts?: { next_accounts?: { due_on?: string; overdue?: boolean }; next_due?: string; overdue?: boolean };
  confirmation_statement?: { next_due?: string; overdue?: boolean };
};

type ApiSearch = {
  items?: {
    title?: string;
    company_number?: string;
    company_status?: string;
    date_of_creation?: string;
    address_snippet?: string;
  }[];
};

type ApiOfficers = {
  active_count?: number;
  items?: { name?: string; officer_role?: string; appointed_on?: string; resigned_on?: string }[];
};

const STATUSES: Record<string, string> = {
  active: "Active",
  dissolved: "Dissolved",
  liquidation: "In liquidation",
  receivership: "In receivership",
  administration: "In administration",
  "voluntary-arrangement": "In a voluntary arrangement",
  "insolvency-proceedings": "In insolvency proceedings",
  "converted-closed": "Converted or closed",
  registered: "Registered",
  removed: "Removed",
  open: "Open",
  closed: "Closed",
};

const words = (code: string | undefined) => {
  const text = (code ?? "").replaceAll("-", " ");
  return text ? text[0].toUpperCase() + text.slice(1) : "Unknown";
};
const statusWords = (code: string | undefined) => STATUSES[code ?? ""] ?? words(code);

const day = (value: string | undefined) => (/^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value! : null);

async function ask<T>(key: string, path: string, signal?: AbortSignal): Promise<T | null> {
  // Their limit is 600 requests in five minutes for each key.
  return politely(
    "Companies House",
    () =>
      askProviderJson<T>("Companies House", `${PROVIDERS.companiesHouse()}${path}`, {
        headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, accept: "application/json" },
        signal,
      }),
    { limit: 500, windowSeconds: 300 },
  );
}

/** Whether Companies House turned the key down, as against any other trouble. */
export const isBadKey = (error: unknown) => error instanceof FetchProblem && (error.status === 401 || error.status === 403);

export async function searchCompanies(key: string, query: string, limit = 20, signal?: AbortSignal): Promise<CompanyCandidate[]> {
  const params = new URLSearchParams({ q: query.slice(0, 160), items_per_page: String(limit) });
  const found = await ask<ApiSearch>(key, `/search/companies?${params}`, signal);
  return (found?.items ?? []).flatMap((item) => {
    const number = normaliseCompanyNumber(item.company_number);
    const name = cleanText(item.title, 200);
    if (!number || !name) return [];
    return {
      number,
      name: tidyCase(name),
      status: statusWords(item.company_status),
      incorporatedOn: day(item.date_of_creation),
      address: cleanText(item.address_snippet, 200),
    };
  });
}

/** A company's register entry, or null if there is no such number. */
export async function getCompany(key: string, number: string, signal?: AbortSignal): Promise<CompaniesHouseProfile | null> {
  const path = `/company/${encodeURIComponent(number)}`;
  const [company, officers] = await Promise.all([
    ask<ApiCompany>(key, path, signal),
    // The register entry is worth having without them.
    ask<ApiOfficers>(key, `${path}/officers?items_per_page=50`, signal).catch(() => null),
  ]);
  return company ? readCompany(company, officers, number) : null;
}

export function readCompany(company: ApiCompany, officers: ApiOfficers | null, number: string): CompaniesHouseProfile {
  const codes = (company.sic_codes ?? []).filter((c) => /^\d{5}$/.test(c));
  const serving = (officers?.items ?? []).filter((o) => o.name && !o.resigned_on);
  const accountsDue = company.accounts?.next_accounts?.due_on ?? company.accounts?.next_due;
  return {
    number: normaliseCompanyNumber(company.company_number) ?? number,
    name: tidyCase(cleanText(company.company_name, 200) ?? number),
    status: statusWords(company.company_status),
    statusNote:
      company.company_status_detail === "active-proposal-to-strike-off"
        ? "There is a proposal to strike it off the register"
        : company.undeliverable_registered_office_address
          ? "Post to its registered office comes back"
          : company.registered_office_is_in_dispute
            ? "Its registered office is in dispute"
            : null,
    incorporatedOn: day(company.date_of_creation),
    ceasedOn: day(company.date_of_cessation),
    address: readAddress(company.registered_office_address),
    activities: codes.map((code) => ({ code, label: sicWords(code) ?? `SIC code ${code}` })),
    industry: industryFromSic(codes),
    accounts: day(accountsDue)
      ? { dueOn: day(accountsDue), overdue: Boolean(company.accounts?.next_accounts?.overdue ?? company.accounts?.overdue) }
      : null,
    confirmationStatement: day(company.confirmation_statement?.next_due)
      ? { dueOn: day(company.confirmation_statement?.next_due), overdue: Boolean(company.confirmation_statement?.overdue) }
      : null,
    officers: serving.slice(0, 8).map((o) => ({
      name: tidyPerson(cleanText(o.name, 120) ?? ""),
      role: words(o.officer_role?.replace(/^corporate-/, "").replace(/^llp-/, "LLP-")),
      appointedOn: day(o.appointed_on),
    })),
    officerCount: Math.max(serving.length, officers?.active_count ?? 0),
  };
}

function readAddress(a: ApiAddress | undefined): PostalAddress | null {
  if (!a) return null;
  // "12" and "High Street" belong on one line; "Unit 4, Mill House" and "High Street" do not.
  const street = a.premises && a.address_line_1 ? `${a.premises}${/^\d+[a-z]?$/i.test(a.premises) ? " " : ", "}${a.address_line_1}` : (a.premises ?? a.address_line_1);
  const address = {
    addressLine: cleanText([street, a.address_line_2].filter(Boolean).join(", "), 200),
    city: cleanText(a.locality, 100),
    postcode: cleanText(a.postal_code, 20),
    // Most entries leave the country out, and a UK register means the UK.
    country: countryName(cleanText(a.country && a.country !== "Not specified" ? a.country : "United Kingdom", 60)),
  };
  return address.addressLine || address.postcode ? address : null;
}

export type CompanyClues = {
  /** What the CRM calls it. */
  name: string;
  companyNumber: string | null;
  website?: { name: string | null; companyNumber: string | null; postcode: string | null } | null;
};

/**
 * Finds the register entry for a company. It is certain when somebody gave the
 * number, when the company prints that number on its own website, or when the
 * name and postcode both agree. Otherwise it returns the likely ones and a
 * person decides: names on their own match the wrong company too often.
 */
export async function lookUpCompany(
  key: string,
  { name, companyNumber, website }: CompanyClues,
  signal?: AbortSignal,
): Promise<CompaniesHouseFacts | null> {
  if (companyNumber) {
    const number = normaliseCompanyNumber(companyNumber);
    const profile = number ? await getCompany(key, number, signal) : null;
    if (!profile) throw new FetchProblem("status", `Companies House has no company with the number ${companyNumber}`, 404);
    return { match: "matched", how: "number", profile };
  }

  const printed = website?.companyNumber ? await getCompany(key, website.companyNumber, signal) : null;
  if (printed && (nameMatch(printed.name, name) > 0 || (website?.name && nameMatch(printed.name, website.name) === 2))) {
    return { match: "matched", how: "website", profile: printed };
  }

  const found = rankCandidates(name, await searchCompanies(key, name, 20, signal));
  const samePlace = website?.postcode
    ? found.filter((c) => nameMatch(c.name, name) === 2 && c.status === "Active" && squash(c.address).includes(squash(website.postcode)))
    : [];
  if (samePlace.length === 1) {
    const profile = await getCompany(key, samePlace[0].number, signal);
    if (profile) return { match: "matched", how: "website", profile };
  }

  const candidates = printed
    ? [asCandidate(printed), ...found.filter((c) => c.number !== printed.number)]
    : found;
  return candidates.length > 0 ? { match: "unsure", candidates: candidates.slice(0, 5) } : null;
}

export function asCandidate({ number, name, status, incorporatedOn, address }: CompaniesHouseProfile): CompanyCandidate {
  return { number, name, status, incorporatedOn, address: addressLine(address) };
}

const squash = (text: string | null | undefined) => (text ?? "").replace(/\s/g, "").toUpperCase();

/** Only names that could be the same company, best first, companies still trading before the rest. */
export function rankCandidates(name: string, candidates: CompanyCandidate[]): CompanyCandidate[] {
  return candidates
    .map((candidate, order) => ({ candidate, order, match: nameMatch(candidate.name, name) }))
    .filter((c) => c.match > 0)
    .sort(
      (a, b) =>
        b.match - a.match ||
        Number(b.candidate.status === "Active") - Number(a.candidate.status === "Active") ||
        a.order - b.order,
    )
    .map((c) => c.candidate);
}
