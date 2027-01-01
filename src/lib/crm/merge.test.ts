import { describe, expect, it } from "vitest";

import {
  chosenCustom,
  CONTACT_MERGE_FIELDS,
  defaultChoice,
  differs,
  mergedCompany,
  mergedContact,
  type CompanyRecord,
  type ContactRecord,
} from "./merge";
import { similarCompanies, similarContacts, type PersonToCompare } from "./merge-similar";
import { companyKey, nameFromDomain, nearlySameName, toDomain, workDomain } from "./organizations-names";

const contact = (values: Partial<ContactRecord>): ContactRecord => ({
  id: "a", workspaceId: "w", firstName: null, lastName: null, email: null, phone: null, title: null, linkedinUrl: null,
  organizationId: null, lifecycleStage: "lead", leadSource: null, location: null, tags: [], score: 0, custom: {},
  lastContactedAt: null, lastReplyAt: null, notes: null, ownerId: null,
  createdAt: new Date("2026-05-01"), updatedAt: new Date("2026-06-01"), ...values,
});
const company = (values: Partial<CompanyRecord>): CompanyRecord => ({
  id: "a", workspaceId: "w", name: "A", domain: null, website: null, industry: null, employeeCount: null, kind: "prospect",
  parentId: null, phone: null, linkedinUrl: null, description: null, logoUrl: null, addressLine: null, city: null,
  postcode: null, country: null, companyNumber: null, annualRevenuePence: null, leadSource: null, tags: [], custom: {},
  enrichment: {}, enrichedAt: null, lastContactedAt: null, notes: null, ownerId: null,
  createdAt: new Date("2026-05-01"), updatedAt: new Date("2026-06-01"), ...values,
});

describe("merging two contacts", () => {
  const a = contact({ id: "a", firstName: "Tom", lastName: "Gallagher", email: "tom@x.test", notes: "Likes tea", tags: ["it"] });
  const b = contact({
    id: "b", firstName: "T", phone: "020", email: "t@old.test", notes: "Left a message", tags: ["it", "vip"],
    lifecycleStage: "customer", createdAt: new Date("2025-01-01"), lastReplyAt: new Date("2026-11-11"),
  });

  it("keeps the staying record's values and fills its gaps", () => {
    expect(mergedContact(a, b, {})).toMatchObject({
      firstName: "Tom", lastName: "Gallagher", email: "tom@x.test", phone: "020", notes: "Likes tea",
      tags: ["it", "vip"], createdAt: new Date("2025-01-01"), lastReplyAt: new Date("2026-11-11"),
      // Nobody chose "lead": it is what every new contact gets.
      lifecycleStage: "customer",
    });
  });

  it("does what was chosen, and keeps first and last name together", () => {
    const merged = mergedContact(a, b, { name: "b", email: "b", notes: "both", phone: "a", stage: "a" });
    expect(merged).toMatchObject({
      firstName: "T", lastName: null, email: "t@old.test", phone: null, lifecycleStage: "lead",
      notes: "Likes tea\n\nLeft a message",
    });
  });

  it("only offers a choice where both have something different", () => {
    const asked = CONTACT_MERGE_FIELDS.filter((f) => differs(f, a, b)).map((f) => f.key);
    expect(asked).toEqual(["name", "email", "stage", "notes"]);
    expect(CONTACT_MERGE_FIELDS.filter((f) => defaultChoice(f, a, b) === "b").map((f) => f.key)).toEqual(["phone", "stage"]);
  });

  it("takes nothing from the other when both say the same, or it says nothing", () => {
    const taken = (x: ContactRecord, y: ContactRecord) =>
      CONTACT_MERGE_FIELDS.filter((f) => defaultChoice(f, x, y) === "b").map((f) => f.key);
    expect(taken(contact({ id: "a" }), contact({ id: "b" }))).toEqual([]);
    expect(taken(contact({ id: "a", phone: "020" }), contact({ id: "b", phone: "020" }))).toEqual([]);
  });

  it("merges custom fields one by one", () => {
    const mine = { seats: 5, vip: false, region: "" };
    const theirs = { seats: 9, region: "North", old: "x" };
    expect(chosenCustom(mine, theirs, {})).toEqual({ seats: 5, vip: false, region: "North", old: "x" });
    expect(chosenCustom(mine, theirs, { "custom.seats": "b" })).toMatchObject({ seats: 9 });
  });
});

describe("merging two companies", () => {
  it("never makes a company belong to itself", () => {
    const top = company({ id: "b", name: "Group" });
    expect(mergedCompany(company({ id: "a", parentId: "b" }), top, {}).parentId).toBeNull();
    expect(mergedCompany(company({ id: "a", parentId: "b" }), company({ id: "b", parentId: "c" }), {}).parentId).toBe("c");
    expect(mergedCompany(company({ id: "a" }), company({ id: "b", parentId: "a" }), {}).parentId).toBeNull();
  });

  it("keeps the address in one piece and the newer look-up", () => {
    const a = company({ id: "a", city: "Leeds", enrichment: { from: "a" }, enrichedAt: new Date("2026-01-01") });
    const b = company({ id: "b", city: "York", postcode: "YO1", enrichment: { from: "b" }, enrichedAt: new Date("2026-02-01"), logoUrl: "x" });
    expect(mergedCompany(a, b, {})).toMatchObject({ city: "Leeds", postcode: null, enrichment: { from: "b" }, logoUrl: "x" });
    expect(mergedCompany(a, b, { address: "b" })).toMatchObject({ city: "York", postcode: "YO1" });
  });
});

describe("company names and domains", () => {
  it("finds the domain in whatever was typed", () => {
    expect(["https://www.Acme.co.uk/about?x=1", "acme.co.uk.", "jo@acme.co.uk", "http://acme.co.uk:8080"].map(toDomain)).toEqual(
      Array(4).fill("acme.co.uk"),
    );
    expect(["", "acme", "10.0.0.1", "not a domain.com", "javascript:alert(1)", null].map(toDomain)).toEqual(Array(6).fill(null));
    expect(workDomain("jo@gmail.com")).toBeNull();
    expect(workDomain("jo@acme.test")).toBe("acme.test");
    expect(nameFromDomain("holt-consulting.co.uk")).toBe("Holt Consulting");
  });

  it("sees through Ltd, accents, punctuation and small slips", () => {
    expect(companyKey("The Café & Co. Limited")).toBe("cafe and");
    for (const [a, b] of [
      ["Meridian Legal", "Meridian Legal LLP"],
      ["Ridley & Vane Architects", "Ridley and Vane Architects Ltd"],
      ["Brackenridge Foods", "Brackenrigde Foods"],
      ["ACME UK Ltd", "Acme"],
    ]) expect(nearlySameName(a, b), `${a} / ${b}`).toBe(true);
    for (const [a, b] of [
      ["Studio 7 Design", "Studio 9 Design"],
      ["Harbour FinTech", "Harbour Foods"],
      ["Acme", "Acne"],
      ["🎉", "🚀"],
    ]) expect(nearlySameName(a, b), `${a} / ${b}`).toBe(false);
  });
});

describe("finding duplicates", () => {
  const person = (id: string, values: Partial<PersonToCompare>): PersonToCompare => ({
    id, firstName: null, lastName: null, email: null, phone: null, organizationId: null, ...values,
  });
  const ids = (pairs: Array<{ a: string; b: string; reason: string }>) => pairs.map((p) => `${p.a}${p.b} ${p.reason}`);

  it("pairs people by address, by phone and by name", () => {
    expect(ids(similarContacts([
      person("1", { firstName: "Tom", lastName: "Gallagher", email: "TOM@x.test", phone: "01708 123456", organizationId: "o" }),
      person("2", { firstName: "T", lastName: "Gallagher", email: "tom@X.test " }),
      person("3", { firstName: "Thomas", lastName: "Gallagher", phone: "+44 1708 123 456" }),
      person("4", { firstName: "TOM", lastName: "gallagher" }),
      person("5", { firstName: "Tom", lastName: "Gallagher", organizationId: "other" }),
    ]))).toEqual(["12 Same email address", "13 Same phone number and surname", "14 Same name"]);
  });

  it("does not pair people with no name, one name or a shared switchboard", () => {
    expect(similarContacts([
      person("1", {}), person("2", {}), person("3", { firstName: "Sarah" }), person("4", { firstName: "Sarah" }),
      person("5", { firstName: "A", lastName: "One", phone: "020 7946 0000" }),
      person("6", { firstName: "B", lastName: "Two", phone: "020 7946 0000" }),
    ])).toEqual([]);
  });

  it("pairs companies, and copes with 5,000 of them", () => {
    const some = [
      { id: "1", name: "Meridian Legal LLP", domain: "meridian.test" },
      { id: "2", name: "Meridian Legal", domain: null },
      { id: "3", name: "Something Else", domain: "MERIDIAN.test" },
      { id: "4", name: "Brackenridge Foods", domain: null },
      { id: "5", name: "Brackenrigde Foods", domain: null },
    ];
    expect(ids(similarCompanies(some))).toEqual(["12 Same name", "13 Same domain", "45 Nearly the same name"]);
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `x${i}`, name: `Company ${i * 7919}`, domain: `c${i}.test` }));
    const start = performance.now();
    expect(similarCompanies([...some, ...many])).toHaveLength(3);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
