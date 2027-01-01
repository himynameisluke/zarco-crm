import { describe, expect, it } from "vitest";

import { currentFacts, dismissalKey, fillBlanks, suggestions, type CompanyFields } from "./suggestions";
import type { CompaniesHouseProfile, Enrichment, WebsiteFacts } from "./types";

const empty: CompanyFields = {
  domain: "acme.example", website: null, industry: null, phone: null, addressLine: null, city: null, postcode: null,
  country: null, linkedinUrl: null, description: null, logoUrl: null, companyNumber: null,
};
const site: WebsiteFacts = {
  url: "https://www.acme.example/home", name: "Acme", description: "We make widgets", logoUrl: "https://acme.example/i.png",
  phone: "+44 1632 960001", linkedinUrl: "https://www.linkedin.com/company/acme", socials: [], companyNumber: null,
  address: { addressLine: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "United Kingdom" }, state: "live", badCertificate: false,
};
const profile = {
  number: "01234567", name: "Acme Ltd", industry: "Manufacturing",
  address: { addressLine: "9 Office Park", city: "York", postcode: "YO1 1AA", country: "United Kingdom" },
} as CompaniesHouseProfile;
const facts = (over: Enrichment = {}): Enrichment => ({
  domain: "acme.example",
  website: { at: "2027-01-01", data: site },
  companiesHouse: { at: "2027-01-01", data: { match: "matched", how: "number", profile } },
  ...over,
});

describe("fillBlanks", () => {
  it("fills everything on an empty company, the website's address before the registered one", () => {
    const { changes, filled } = fillBlanks(empty, facts());
    expect(changes).toEqual({
      website: "https://www.acme.example", phone: "+44 1632 960001", linkedinUrl: "https://www.linkedin.com/company/acme",
      description: "We make widgets", logoUrl: "https://acme.example/i.png", addressLine: "1 High Street", city: "Leeds",
      postcode: "LS1 1AA", country: "United Kingdom", companyNumber: "01234567", industry: "Manufacturing",
    });
    expect(filled).toMatchObject({ phone: "+44 1632 960001", address: "1 High Street, Leeds, LS1 1AA" });
  });
  it("leaves alone everything a person typed", () => {
    const typed = { ...empty, phone: "0113 000", industry: "Widgets", description: "Ours", website: "https://other.example", city: "Hull", companyNumber: "7", logoUrl: "https://x/y.png", linkedinUrl: "https://linkedin.com/company/z" };
    expect(fillBlanks(typed, facts()).changes).toEqual({});
  });
  it("finishes an address when the part they typed agrees", () => {
    expect(fillBlanks({ ...empty, city: "LEEDS " }, facts()).changes).toMatchObject({ addressLine: "1 High Street", postcode: "LS1 1AA" });
    expect(fillBlanks({ ...empty, city: "LEEDS " }, facts()).changes).not.toHaveProperty("city");
  });
  it("replaces a logo only if it is the one we put there", () => {
    const old = { ...empty, logoUrl: "https://acme.example/old.png" };
    expect(fillBlanks(old, facts()).changes).not.toHaveProperty("logoUrl");
    expect(fillBlanks(old, facts({ filled: { logoUrl: "https://acme.example/old.png" } })).changes.logoUrl).toBe("https://acme.example/i.png");
  });
  it("does not put back what somebody took away, but offers it", () => {
    const before = facts({ filled: { phone: "+44 1632 960001" } });
    expect(fillBlanks(empty, before).changes).not.toHaveProperty("phone");
    expect(suggestions(empty, before).map((s) => s.field)).toContain("phone");
  });
  it("takes nothing from a parked name, an unsure match or nothing at all", () => {
    expect(fillBlanks(empty, { domain: "acme.example", website: { at: null, data: { ...site, state: "parked" } } }).changes).toEqual({});
    expect(fillBlanks(empty, { companiesHouse: { at: null, data: { match: "unsure", candidates: [] } } }).changes).toEqual({});
    expect(fillBlanks(empty, {}).changes).toEqual({});
  });
  it("fills the domain of a company that only had a website", () => {
    expect(fillBlanks({ ...empty, domain: null, website: "https://acme.example" }, facts()).changes.domain).toBe("acme.example");
  });
});

describe("suggestions", () => {
  const typed = { ...empty, website: "http://acme.example", phone: "01632 960001", linkedinUrl: "https://uk.linkedin.com/company/Acme/", companyNumber: "1234567", city: "Leeds", addressLine: "1 high street", postcode: "LS1 1AA", description: "we make widgets.", industry: "Manufacturing", logoUrl: "https://acme.example/theirs.png" };
  it("says nothing when the two agree, however they are written", () => {
    expect(suggestions(typed, facts())).toEqual([]);
    expect(suggestions({ ...typed, phone: "+44 (0)1632 960001" }, facts())).toEqual([]);
  });
  it("offers what differs, with what they have now", () => {
    const list = suggestions({ ...typed, phone: "0113 496 0000", city: "Hull" }, facts());
    expect(list.map((s) => [s.field, s.current, s.value])).toEqual([
      ["phone", "0113 496 0000", "+44 1632 960001"],
      ["address", "1 high street, Hull, LS1 1AA", "1 High Street, Leeds, LS1 1AA"],
    ]);
  });
  it("does not offer again what somebody turned down, unless it changes", () => {
    const company = { ...typed, phone: "0113 496 0000" };
    const [phone] = suggestions(company, facts());
    expect(suggestions(company, facts({ dismissed: [dismissalKey(phone)] }))).toEqual([]);
    const moved = facts({ dismissed: [dismissalKey(phone)], website: { at: null, data: { ...site, phone: "01904 960002" } } });
    expect(suggestions(company, moved)).toHaveLength(1);
  });
});

describe("currentFacts", () => {
  it("drops facts about a domain or number the company no longer has", () => {
    expect(currentFacts({ ...empty, domain: "new.example" }, facts())).not.toHaveProperty("website");
    expect(currentFacts({ ...empty, domain: "www.acme.example" }, facts())).toHaveProperty("website");
    expect(currentFacts({ ...empty, companyNumber: "7654321" }, facts())).not.toHaveProperty("companiesHouse");
    expect(currentFacts({ ...empty, companyNumber: "1234567" }, facts())).toHaveProperty("companiesHouse");
    expect(currentFacts(empty, {})).toEqual({});
  });
});
