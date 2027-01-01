import { addressLine } from "./address";
import { nameWords } from "./company-name";
import { toDomain } from "./domain";
import type { CompaniesHouseProfile, CompanyCandidate, Enrichment, FillField, PostalAddress } from "./types";
import { normaliseCompanyNumber } from "./website-read";

// What to do with what was found: fill the blanks, and offer the rest. Pure.
// Something a person typed is never replaced without them pressing a button.

/** The columns of a company that a lookup can fill. */
export type CompanyFields = {
  domain: string | null;
  website: string | null;
  industry: string | null;
  phone: string | null;
  addressLine: string | null;
  city: string | null;
  postcode: string | null;
  country: string | null;
  linkedinUrl: string | null;
  description: string | null;
  logoUrl: string | null;
  companyNumber: string | null;
};

export type Offer = {
  field: FillField;
  label: string;
  /** As shown to a person, and as remembered when they turn it down. */
  value: string;
  changes: Partial<CompanyFields>;
  source: string;
};

export type Suggestion = Offer & { current: string };

export const FIELD_LABELS: Record<FillField, string> = {
  website: "Website",
  industry: "Industry",
  phone: "Phone",
  address: "Address",
  linkedinUrl: "LinkedIn",
  description: "Description",
  logoUrl: "Logo",
  companyNumber: "Company number",
};

/**
 * The stored facts that are still about this company. Somebody may have
 * corrected its website or company number since they were looked up.
 */
export function currentFacts(company: CompanyFields, stored: Enrichment): Enrichment {
  const facts = { ...stored };
  if ((stored.domain ?? null) !== domainOf(company)) {
    delete facts.website;
    delete facts.dns;
    delete facts.registration;
  }
  const registered = facts.companiesHouse?.data;
  const number = normaliseCompanyNumber(company.companyNumber);
  if (number && (registered?.match === "unsure" || (registered && registered.profile.number !== number))) {
    delete facts.companiesHouse;
  }
  return facts;
}

/** The domain to look a company up by. */
export const domainOf = (company: Pick<CompanyFields, "domain" | "website">) => toDomain(company.domain) ?? toDomain(company.website);

export function registeredCompany(facts: Enrichment): CompaniesHouseProfile | null {
  const found = facts.companiesHouse?.data;
  return found?.match === "matched" ? found.profile : null;
}

/** The best value found for each field. */
export function offers(facts: Enrichment): Offer[] {
  const site = facts.website?.data;
  const register = registeredCompany(facts);
  const list: Offer[] = [];
  const offer = (field: FillField, value: string | null | undefined, source: string, changes: Partial<CompanyFields>) => {
    if (value && !list.some((o) => o.field === field)) list.push({ field, label: FIELD_LABELS[field], value, changes, source });
  };
  const offerAddress = (address: PostalAddress | null | undefined, source: string) =>
    address && offer("address", addressLine(address), source, address);

  if (site?.state === "live") {
    const home = new URL(site.url).origin;
    offer("website", home, "Their website", { website: home });
    offer("phone", site.phone, "Their website", { phone: site.phone });
    offer("linkedinUrl", site.linkedinUrl, "Their website", { linkedinUrl: site.linkedinUrl });
    offer("description", site.description, "Their website", { description: site.description });
    offer("logoUrl", site.logoUrl, "Their website", { logoUrl: site.logoUrl });
    offerAddress(site.address, "Their website");
  }
  if (register) {
    offer("companyNumber", register.number, "Companies House", { companyNumber: register.number });
    offer("industry", register.industry, "Companies House", { industry: register.industry });
    offerAddress(register.address, "Companies House");
  }
  return list;
}

const blank = (value: string | null | undefined) => !value?.trim();
const same = (a: string | null | undefined, b: string | null | undefined) => nameWords(a ?? "").join(" ") === nameWords(b ?? "").join(" ");

/** The digits that matter: "+44 (0)1632 960001" and "01632 960001" are one number. */
const phoneDigits = (phone: string) => phone.replace(/\(0\)/g, "").replace(/\D/g, "").replace(/^(00)?44(?=\d{9,})/, "").replace(/^0/, "");

const linkedinPath = (url: string) => /linkedin\.com\/([^?#]+)/i.exec(url)?.[1].replace(/\/+$/, "").toLowerCase() ?? url.toLowerCase();

function currentValue(company: CompanyFields, field: FillField): string | null {
  if (field === "address") return addressLine(company);
  return blank(company[field]) ? null : company[field];
}

function agrees(company: CompanyFields, { field, changes, value }: Offer): boolean {
  const current = currentValue(company, field);
  if (current === null) return false;
  switch (field) {
    case "phone":
      return phoneDigits(current) === phoneDigits(value);
    case "linkedinUrl":
      return linkedinPath(current) === linkedinPath(value);
    case "website":
      return toDomain(current) === toDomain(value);
    case "companyNumber":
      return normaliseCompanyNumber(current) === normaliseCompanyNumber(value);
    case "logoUrl":
      return true; // Nobody types a logo, and one is enough.
    case "address":
      return partsAgree(company, changes);
    default:
      return same(current, value);
  }
}

/** Every part of the address they typed is the same as the part that was found. */
function partsAgree(company: CompanyFields, found: Partial<CompanyFields>) {
  return (["addressLine", "city", "postcode"] as const).every((part) => blank(company[part]) || same(company[part], found[part]));
}

/**
 * The changes that fill blank fields, and nothing else. A logo is replaced if
 * it is one we put there, since the old address stops working when a site moves it.
 */
export function fillBlanks(company: CompanyFields, facts: Enrichment): { changes: Partial<CompanyFields>; filled: Enrichment["filled"] } {
  const changes: Partial<CompanyFields> = {};
  const filled: Enrichment["filled"] = { ...facts.filled };
  for (const offer of offers(facts)) {
    const current = currentValue(company, offer.field);
    // We put this here before, or offered it, and somebody took it away.
    if (current === null && (facts.filled?.[offer.field] === offer.value || facts.dismissed?.includes(dismissalKey(offer)))) continue;
    const ourLogo = offer.field === "logoUrl" && current !== null && current === facts.filled?.logoUrl;
    if (current !== null && !ourLogo && !(offer.field === "address" && partsAgree(company, offer.changes))) continue;
    let used = false;
    for (const [column, value] of Object.entries(offer.changes) as [keyof CompanyFields, string | null][]) {
      if (value && value !== company[column] && (ourLogo || blank(company[column]))) {
        changes[column] = value;
        used = used || column !== "country";
      }
    }
    if (used) filled[offer.field] = offer.value;
  }
  if (blank(company.domain) && facts.domain && facts.website?.data?.state === "live") changes.domain = facts.domain;
  return { changes, filled };
}

export const dismissalKey = (offer: Pick<Offer, "field" | "value">) => `${offer.field}:${offer.value}`;

export const candidateKey = (number: string) => `companiesHouse:${number}`;

/** Register entries that could be this company, less the ones somebody has said are not. */
export function candidatesToConfirm(facts: Enrichment): CompanyCandidate[] {
  const found = facts.companiesHouse?.data;
  return found?.match === "unsure" ? found.candidates.filter((c) => !facts.dismissed?.includes(candidateKey(c.number))) : [];
}

/** Found values that differ from what the company has, unless somebody has turned them down. */
export function suggestions(company: CompanyFields, facts: Enrichment): Suggestion[] {
  const dismissed = new Set(facts.dismissed);
  return offers(facts).flatMap((offer) =>
    agrees(company, offer) || dismissed.has(dismissalKey(offer))
      ? []
      : [{ ...offer, current: currentValue(company, offer.field) ?? "" }],
  );
}
