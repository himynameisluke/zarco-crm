import { nameMatch } from "./company-name";
import { domainOf, offers, type CompanyFields } from "./suggestions";
import type { CompaniesHouseProfile, WebsiteFacts } from "./types";

/** What a new company form can be filled in with. Null where nothing was found. */
export type CompanyValues = CompanyFields & { name: string };

const EMPTY: CompanyFields = {
  domain: null,
  website: null,
  industry: null,
  phone: null,
  addressLine: null,
  city: null,
  postcode: null,
  country: null,
  linkedinUrl: null,
  description: null,
  logoUrl: null,
  companyNumber: null,
};

export function valuesFromWebsite(site: WebsiteFacts, fallbackName: string): CompanyValues {
  const found = offers({ website: { at: null, data: site } }).map((o) => o.changes);
  const values: CompanyFields = Object.assign({}, EMPTY, ...found);
  return { ...values, domain: domainOf(values), name: site.name ?? fallbackName };
}

export function valuesFromRegister(profile: CompaniesHouseProfile): CompanyValues {
  const found = offers({ companiesHouse: { at: null, data: { match: "matched", how: "number", profile } } }).map((o) => o.changes);
  return Object.assign({ name: profile.name }, EMPTY, ...found);
}

/**
 * Both together. Their website knows better how to reach them and what they
 * call themselves. The address is taken whole from one or the other.
 */
export function mergeValues(website: CompanyValues | null, register: CompanyValues): CompanyValues {
  if (!website) return register;
  const merged = { ...register };
  for (const [key, value] of Object.entries(website) as [keyof CompanyValues, string | null][]) {
    if (value && key !== "name") merged[key] = value;
  }
  if (website.addressLine || website.postcode) {
    const { addressLine, city, postcode, country } = website;
    Object.assign(merged, { addressLine, city, postcode, country: country ?? register.country });
  }
  if (nameMatch(website.name, register.name) > 0) merged.name = website.name;
  return merged;
}
