import { describe, expect, it } from "vitest";

import { readCompanyRow, readContactRow } from "./import";
import { canBeOnePerson, companyPlanner, contactPlanner, type KnownCompany, type KnownContact } from "./import-plan";

const RULES = { policy: "fill" as const, ownerId: null, tags: [], createCompanies: true };
const newId = (kind: string) => `new ${kind}`;
const MEMBERS = [{ id: "m1", name: "Sam Okafor", email: "sam@zarco.test" }];

const person = (id: string, values: Partial<KnownContact>): KnownContact => ({
  id, at: Number(id.slice(1)), firstName: null, lastName: null, email: null, organizationId: null, tags: [], custom: {}, lifecycleStage: "lead", ...values,
});
const firm = (id: string, name: string, domain: string | null = null): KnownCompany => ({ id, at: Number(id.slice(1)), name, domain, tags: [], custom: {} });

const planContacts = (
  rows: Array<Record<string, string>>,
  known: { contacts?: KnownContact[]; companies?: KnownCompany[] } = {},
  rules: Partial<typeof RULES> | { policy: "skip" | "overwrite" } = {},
) =>
  rows
    .map((cells, i) => ({ n: i + 2, ...readContactRow({ n: i + 2, cells }, []) }))
    .map(contactPlanner({ contacts: [], companies: [], ...known }, { ...RULES, ...rules }, MEMBERS, newId));
const planCompanies = (rows: Array<Record<string, string>>, companies: KnownCompany[] = []) =>
  rows
    .map((cells, i) => ({ n: i + 2, ...readCompanyRow({ n: i + 2, cells }, []) }))
    .map(companyPlanner({ contacts: [], companies }, RULES, MEMBERS, newId));

describe("canBeOnePerson", () => {
  const name = (text: string) => ({ firstName: text.split(" ")[0] || null, lastName: text.split(" ").slice(1).join(" ") || null });
  it.each([["J Smith", "Jo Smith"], ["Ann", "Ann Ames"], ["Annie Ames", "Ann Ames"], ["Smith Jo", "Jo Smith"], ["Zoë Hale", "zoe hale"], ["Gwendolin Pryce", "Gwendolyn Pryce"], ["", "Jo Smith"]])(
    "%j and %j can",
    (a, b) => expect(canBeOnePerson(name(a), name(b))).toBe(true),
  );
  it.each([["Ann Ames", "Bob Barr"], ["John Smith", "Jane Smith"], ["Ann Ames", "Ann Jones"], ["Accounts", "Jo Smith"]])("%j and %j cannot", (a, b) =>
    expect(canBeOnePerson(name(a), name(b))).toBe(false),
  );
});

describe("planning contacts", () => {
  it("makes two people of two names at one address, and says so", () => {
    const [first, second, again] = planContacts([
      { fullName: "Ann Ames", email: "info@acme.test" },
      { fullName: "Bob Barr", email: "info@acme.test" },
      { fullName: "Bob Barr", email: "INFO@acme.test", phone: "020" },
    ]);
    expect(first).toMatchObject({ result: "added", notes: [] });
    expect(second).toMatchObject({ result: "added", notes: ["Has the same address as Ann Ames in row 2"], insert: { values: { email: "info@acme.test" } } });
    expect(again).toMatchObject({ result: "updated", match: { name: "Bob Barr", row: 3 }, update: { changes: { phone: "020" } } });
  });

  it("joins a row to the person of that name at a shared address, not to the first one", () => {
    const contacts = [person("c1", { firstName: "Ann", email: "info@acme.test" }), person("c2", { firstName: "Bob", lastName: "Barr", email: "info@acme.test" })];
    expect(planContacts([{ fullName: "Bob Barr", email: "info@acme.test", phone: "020" }], { contacts })[0]).toMatchObject({ match: { id: "c2" } });
  });

  it("says when somebody is here already and the file has nothing new", () => {
    const contacts = [person("c1", { firstName: "Ann", email: "Ann@Acme.test", phone: "020" })];
    const row = [{ fullName: "Ann", email: "ann@acme.test", phone: "999" }];
    expect(planContacts(row, { contacts })[0]).toMatchObject({ result: "unchanged", match: { id: "c1", name: "Ann" } });
    expect(planContacts(row, { contacts }, { policy: "skip" })[0]).toMatchObject({ result: "skipped" });
    expect(planContacts(row, { contacts }, { policy: "overwrite" })[0]).toMatchObject({ result: "updated", update: { changes: { phone: "999" } } });
  });

  it("finds people with no address by name and company, in the CRM and further up the file", () => {
    const known = { companies: [firm("o1", "Acme Ltd")], contacts: [person("c1", { firstName: "Dee", lastName: "Dunn", organizationId: "o1" })] };
    const plans = planContacts([{ fullName: "Dee Dunn", company: "ACME" }, { fullName: "Dee Dunn" }, { fullName: "dee dunn", phone: "020" }], known);
    expect(plans.map((p) => [p.result, p.match?.id ?? null])).toEqual([["unchanged", "c1"], ["added", null], ["updated", "new contact:3"]]);
  });

  it("goes by a company's domain only where the names agree", () => {
    const companies = [firm("o1", "Acme Holdings", "acme.test"), firm("o2", "Birch Ltd", "gmail.com")];
    const plans = planContacts(
      [
        { fullName: "A", email: "a@x.test", company: "Acme", companyDomain: "www.acme.test" },
        { fullName: "B", email: "b@x.test", company: "Cedar", companyDomain: "acme.test" },
        { fullName: "C", email: "c@gmail.com", company: "Dune", companyDomain: "gmail.com" },
        { fullName: "D", email: "d@y.test", companyDomain: "acme.test" },
        { fullName: "E", email: "e@y.test", companyDomain: "gmail.com" },
        { fullName: "F", email: "f@acme.test" },
      ],
      { companies },
    );
    expect(plans.map((p) => p.insert?.values.organizationId)).toEqual(["o1", "new company:cedar", "new company:dune", "o1", undefined, "o1"]);
    expect(plans.map((p) => p.newCompany?.domain)).toEqual([undefined, null, null, undefined, undefined, undefined]);
    expect(plans[0].under).toBe("Acme Holdings");
  });

  it("adds a company once, and only for somebody who goes under it", () => {
    const contacts = [person("c1", { firstName: "Ann", email: "ann@acme.test", organizationId: "o9" })];
    const plans = planContacts(
      [
        { fullName: "Ann", email: "ann@acme.test", company: "Acme", phone: "020" },
        { fullName: "Bob", email: "bob@acme.test", company: "Acme Ltd" },
        { fullName: "Cat", email: "cat@acme.test", company: "ACME" },
      ],
      { contacts },
    );
    expect(plans.map((p) => p.newCompany?.name)).toEqual([undefined, "Acme Ltd", undefined]);
    expect(planContacts([{ fullName: "Bob", company: "Acme" }], {}, { createCompanies: false })[0].notes).toEqual(["Company left out: “Acme” is not here"]);
  });

  it("names the owner by address or name, and says when it cannot", () => {
    const plans = planContacts([{ fullName: "A", owner: "SAM@zarco.test" }, { fullName: "B", owner: "sam okafor" }, { fullName: "C", owner: "Ali" }]);
    expect(plans.map((p) => p.insert?.values.ownerId)).toEqual(["m1", "m1", null]);
    expect(plans[2].notes).toEqual(["Owner left out: nobody here is called “Ali”"]);
  });

  it("copes with thousands of people at one made-up address", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ fullName: `${String.fromCharCode(97 + (i % 26))}x${i}q`, email: "none@none.test" }));
    const started = performance.now();
    expect(planContacts([...rows, rows[42]]).filter((p) => p.result === "added")).toHaveLength(5000);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("planning companies", () => {
  it("keeps two companies on one domain apart, and the domain with the first", () => {
    const plans = planCompanies([{ name: "Town Council", domain: "town.test" }, { name: "Parks", domain: "town.test" }, { name: "Town Council Ltd", website: "https://town.test" }]);
    expect(plans.map((p) => p.result)).toEqual(["added", "added", "updated"]);
    expect(plans[1]).toMatchObject({ notes: ["Domain left out: town.test is Town Council’s"] });
    expect(plans[1].insert?.values).not.toHaveProperty("domain");
  });

  it("brings our own export back unchanged, two companies with one domain included", () => {
    const plans = planCompanies([{ name: "Acme", domain: "acme.test" }, { name: "Birch", domain: "acme.test" }], [firm("o1", "Acme", "acme.test"), firm("o2", "Birch", "acme.test")]);
    expect(plans.map((p) => [p.result, p.match?.id, p.notes])).toEqual([["unchanged", "o1", []], ["unchanged", "o2", []]]);
  });

  it("finds a company by a domain an earlier row filled in", () => {
    const plans = planCompanies([{ name: "Acme", domain: "acme.test" }, { name: "Acme Group", domain: "acme.test", city: "Leeds" }], [firm("o1", "Acme")]);
    expect(plans.map((p) => [p.result, p.match?.id])).toEqual([["updated", "o1"], ["updated", "o1"]]);
  });
});
