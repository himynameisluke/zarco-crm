import { describe, expect, it } from "vitest";

import { emailStatuses, gaps, inWords, yearsSince } from "./summary";
import type { Enrichment, WebsiteFacts } from "./types";
import { mergeValues, valuesFromRegister, valuesFromWebsite } from "./values";

const context = { domain: "acme.example", hasCompaniesHouse: true, isAdmin: true };

describe("gaps", () => {
  it("says nothing when everything was found", () => {
    expect(gaps({ dns: { at: "x", data: {} as never } }, context)).toEqual([]);
  });
  it("tells nothing found from not answered, and from an earlier answer", () => {
    const facts: Enrichment = {
      website: { at: null, data: null, problem: "The site did not answer in time" },
      registration: { at: "2027-01-01", data: null },
      news: { at: "2026-12-01", data: { items: [] }, problem: "The news search could not be reached" },
      companiesHouse: { at: "2027-01-01", data: null },
    };
    expect(gaps(facts, context)).toEqual([
      "Website: The site did not answer in time.",
      "No registration date is published for acme.example.",
      "Companies House has nobody by this name.",
      "News: The news search could not be reached. What is shown is from an earlier look.",
    ]);
  });
  it("explains a company with nothing to go on, a personal address and a parked name", () => {
    expect(gaps({}, { ...context, domain: null })[0]).toMatch(/no website or email domain/);
    expect(gaps({}, { ...context, domain: "gmail.com" })[0]).toMatch(/personal email service/);
    expect(gaps({ website: { at: "x", data: { state: "parked" } as WebsiteFacts } }, context)[0]).toMatch(/for sale/);
    expect(gaps({}, { ...context, hasCompaniesHouse: false, isAdmin: false })[0]).toMatch(/An admin can add/);
  });
  it("says when the web address has been corrected since", () => {
    expect(gaps({ domain: "old.example" }, context)).toEqual(["The web address has changed since this was looked up. Look up again to read acme.example."]);
    expect(gaps({ domain: "acme.example" }, context)).toEqual([]);
  });
  it("says so when somebody has refused every candidate", () => {
    const one = { number: "01234567", name: "Acme", status: "Active", incorporatedOn: null, address: null };
    const facts: Enrichment = { companiesHouse: { at: "x", data: { match: "unsure", candidates: [one] } } };
    expect(gaps(facts, context)).toEqual([]);
    expect(gaps({ ...facts, dismissed: ["companiesHouse:01234567"] }, context)[0]).toMatch(/None of the companies/);
  });
});

it("puts statuses, lists and ages in words", () => {
  expect(emailStatuses({ spf: "missing", dmarc: "none" })).toEqual([
    { label: "DMARC is only watching", tone: "warn" },
    { label: "No SPF", tone: "crit" },
  ]);
  expect(inWords(["phone", "address", "logo"])).toBe("phone, address and logo");
  const now = new Date("2027-01-01T12:00:00Z");
  expect(yearsSince("2020-01-01", now)).toBe(7);
  expect(yearsSince("2020-01-02", now)).toBe(6);
  expect(yearsSince("2026-06-01", now)).toBeNull();
});

describe("values for a new company form", () => {
  const site = {
    url: "https://www.acme.example/", name: "Acme", description: "Widgets", logoUrl: null, phone: "01632 960001", linkedinUrl: null,
    socials: [], address: { addressLine: null, city: null, postcode: "LS1 1AA", country: null }, companyNumber: null, state: "live", badCertificate: false,
  } satisfies WebsiteFacts;
  const register = valuesFromRegister({
    number: "01234567", name: "Acme Holdings Limited", industry: "Manufacturing",
    address: { addressLine: "9 Park", city: "York", postcode: "YO1 1AA", country: "United Kingdom" },
  } as never);

  it("takes contact details from the website and registration details from the register", () => {
    const merged = mergeValues(valuesFromWebsite(site, "acme.example"), register);
    expect(merged).toMatchObject({
      name: "Acme", domain: "acme.example", website: "https://www.acme.example", phone: "01632 960001",
      companyNumber: "01234567", industry: "Manufacturing",
      // Never half of one address and half of the other.
      addressLine: null, city: null, postcode: "LS1 1AA", country: "United Kingdom",
    });
  });
  it("uses the registered name when the website calls itself something else", () => {
    expect(mergeValues(valuesFromWebsite({ ...site, name: "Welcome" }, "x"), register).name).toBe("Acme Holdings Limited");
    expect(mergeValues(null, register)).toEqual(register);
  });
});
