import { describe, expect, it } from "vitest";

import { bareDomain, certainMatch, indexCompanies, suggestCompanies, workDomain, type Company } from "./match";

const companies: Company[] = [
  { id: "aldgate", name: "Aldgate Clearing Bank", domain: "aldgateclearing.co.uk" },
  { id: "kestrel", name: "Kestrel Logistics Group", domain: "https://www.KestrelLogistics.co.uk/" },
  { id: "northbridge", name: "Northbridge Cyber MSP", domain: "northbridgecyber.co.uk" },
  { id: "meridian", name: "Meridian Legal LLP", domain: null },
  { id: "acme-uk", name: "Acme UK", domain: "acme.com" },
  { id: "acme-us", name: "Acme US", domain: "acme.com" },
  { id: "twin-1", name: "Phoenix Ltd", domain: null },
  { id: "twin-2", name: "phoenix  ltd", domain: null },
];
const index = indexCompanies(companies);
const match = (name: string, billingEmail: string | null, parentBillingEmail?: string) =>
  certainMatch({ name, billingEmail, parentBillingEmail }, index);

describe("domains", () => {
  it("reads them out of addresses, links and bare text", () => {
    expect(bareDomain("https://user@www.Acme.co.uk:8443/a?b#c")).toBe("acme.co.uk");
    expect(bareDomain("jo@acme.co.uk")).toBe("acme.co.uk");
    expect(bareDomain("acme")).toBeNull();
    expect(bareDomain("  ")).toBeNull();
    expect(workDomain("jo@gmail.com")).toBeNull();
    expect(workDomain("acme.co.uk")).toBeNull();
  });
});

describe("linking by itself", () => {
  it("links on the billing email's domain", () => {
    expect(match("Aldgate (renamed)", "procurement@aldgateclearing.co.uk")).toBe("aldgate");
    expect(match("KLG", "security@kestrellogistics.co.uk")).toBe("kestrel");
  });

  it("links on exactly the same name when only one company has it", () => {
    expect(match("meridian legal llp", "it@gmail.com")).toBe("meridian");
    expect(match("Phoenix Ltd", null)).toBeNull();
    expect(match("Meridian Legal", null)).toBeNull();
  });

  it("leaves it to a person when there is doubt", () => {
    expect(match("Acme", "billing@acme.com")).toBeNull();
    expect(match("Aldgate Clearing Bank", "billing@kestrellogistics.co.uk")).toBeNull();
    expect(match("Somebody", "jo@gmail.com")).toBeNull();
    expect(match("Somebody", "jo@mail.aldgateclearing.co.uk")).toBeNull();
  });

  it("uses the name to choose between companies that share a domain", () => {
    expect(match("Acme UK", "billing@acme.com")).toBe("acme-uk");
  });

  it("does not take a customer for its MSP when the MSP pays", () => {
    expect(match("New Customer Ltd", "billing@northbridgecyber.co.uk", "accounts@northbridgecyber.co.uk")).toBeNull();
    expect(match("Meridian Legal LLP", "billing@northbridgecyber.co.uk", "accounts@northbridgecyber.co.uk")).toBe("meridian");
  });
});

describe("suggestions", () => {
  it("puts the surest first and says why", () => {
    const found = suggestCompanies({ name: "Aldgate Bank Ltd", billingEmail: "x@kestrellogistics.co.uk" }, companies);
    expect(found.map((s) => [s.id, s.why])).toEqual([
      ["kestrel", "Same web address as the billing email"],
      ["aldgate", "Similar name"],
    ]);
  });

  it("knows where the billing contact works, and can find nothing", () => {
    expect(suggestCompanies({ name: "Zzz", billingEmail: "jo@gmail.com", contactCompanyId: "meridian" }, companies)[0].id).toBe("meridian");
    expect(suggestCompanies({ name: "Zzz Ltd", billingEmail: null }, companies)).toEqual([]);
  });
});
