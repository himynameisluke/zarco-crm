import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true, retryAfter: 0 }) }));

import { lookUpCompany, rankCandidates, readCompany } from "./companies-house";
import { industryFromSic } from "./industry";
import { aboutCompany, readNews, searchName } from "./news-read";
import { readRegistration } from "./registration";
import { sicWords } from "./sic-codes";

const company = {
  company_name: "SOLENT MARINE INSURANCE LIMITED",
  company_number: "01234567",
  company_status: "active",
  date_of_creation: "1998-03-02",
  registered_office_address: { premises: "1", address_line_1: "Quay Road", locality: "Southampton", postal_code: "SO14 1AA", country: "England" },
  sic_codes: ["65120", "82990"],
  accounts: { next_accounts: { due_on: "2027-09-30", overdue: false } },
  confirmation_statement: { next_due: "2026-12-16", overdue: true },
};

describe("Companies House", () => {
  it("reads a register entry", () => {
    const profile = readCompany(
      company,
      {
        active_count: 2,
        items: [
          { name: "WYNN, Beatrice", officer_role: "director", appointed_on: "2015-01-05" },
          { name: "OLD, Gone", officer_role: "director", resigned_on: "2016-01-01" },
          { name: "QUAY SECRETARIES LIMITED", officer_role: "corporate-secretary" },
        ],
      },
      "01234567",
    );
    expect(profile).toMatchObject({
      name: "Solent Marine Insurance Limited",
      status: "Active",
      statusNote: null,
      address: { addressLine: "1 Quay Road", city: "Southampton", postcode: "SO14 1AA", country: "United Kingdom" },
      industry: "Insurance",
      accounts: { dueOn: "2027-09-30", overdue: false },
      confirmationStatement: { dueOn: "2026-12-16", overdue: true },
      officerCount: 2,
    });
    expect(profile.activities[0]).toEqual({ code: "65120", label: "Non-life insurance" });
    expect(profile.officers).toEqual([
      { name: "Beatrice Wynn", role: "Director", appointedOn: "2015-01-05" },
      { name: "Quay Secretaries Limited", role: "Secretary", appointedOn: null },
    ]);
  });

  it("reads a nearly empty one, and one in trouble", () => {
    expect(readCompany({}, null, "00000001")).toMatchObject({ number: "00000001", status: "Unknown", address: null, accounts: null, officers: [], industry: null });
    expect(
      readCompany({ company_status: "active", company_status_detail: "active-proposal-to-strike-off" }, null, "1").statusNote,
    ).toMatch(/strike it off/);
    expect(readCompany({ company_status: "some-new-status" }, null, "1").status).toBe("Some new status");
  });

  it("puts the likeliest first and drops the rest", () => {
    const c = (name: string, status = "Active") => ({ number: name, name, status, incorporatedOn: null, address: null });
    expect(
      rankCandidates("Apex", [c("Apex Roofing Ltd"), c("Apex Limited", "Dissolved"), c("The Apex LLP"), c("Zenith Ltd")]).map((x) => x.name),
    ).toEqual(["The Apex LLP", "Apex Limited", "Apex Roofing Ltd"]);
  });

  describe("matching", () => {
    const answers: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      return path in answers ? Response.json(answers[path]) : new Response(null, { status: 404 });
    });
    const search = (...items: unknown[]) => (answers["/search/companies"] = { items });
    const hit = { title: company.company_name, company_number: "01234567", company_status: "active", address_snippet: "1 Quay Road, Southampton, SO14 1AA" };
    answers["/company/01234567"] = company;

    it("is certain of a number somebody gave", async () => {
      expect(await lookUpCompany("k", { name: "Anything", companyNumber: "1234567" })).toMatchObject({ match: "matched", how: "number" });
      await expect(lookUpCompany("k", { name: "X", companyNumber: "99999999" })).rejects.toThrow("no company with the number 99999999");
    });
    it("is certain of a number on their website, if the name agrees", async () => {
      search();
      const website = { name: null, companyNumber: "01234567", postcode: null };
      expect(await lookUpCompany("k", { name: "Solent Marine", companyNumber: null, website })).toMatchObject({ match: "matched", how: "website" });
      expect(await lookUpCompany("k", { name: "Harbour Café", companyNumber: null, website })).toMatchObject({
        match: "unsure",
        candidates: [{ number: "01234567", address: "1 Quay Road, Southampton, SO14 1AA" }],
      });
    });
    it("asks a person when only the name agrees", async () => {
      search(hit);
      expect(await lookUpCompany("k", { name: "Solent Marine Insurance", companyNumber: null })).toMatchObject({ match: "unsure" });
      const website = { name: null, companyNumber: null, postcode: "so141aa" };
      expect(await lookUpCompany("k", { name: "Solent Marine Insurance", companyNumber: null, website })).toMatchObject({ match: "matched" });
    });
    it("finds nothing for a name nobody has", async () => {
      search({ title: "SOMEBODY ELSE LTD", company_number: "07654321" });
      expect(await lookUpCompany("k", { name: "Solent Marine", companyNumber: null })).toBeNull();
    });
  });
});

describe("industries", () => {
  it("turns SIC codes into words people use", () => {
    expect(sicWords("62020")).toBe("Information technology consultancy activities");
    expect(sicWords("00000")).toBeNull();
    expect(industryFromSic(["64191"])).toBe("Banking");
    expect(industryFromSic(["64209", "69102"])).toBe("Legal");
    expect(industryFromSic(["25620"])).toBe("Manufacturing");
    expect(industryFromSic(["99999"])).toBeNull();
    expect(industryFromSic([])).toBeNull();
  });
});

describe("domain registration", () => {
  it("reads the dates and the registrar", () => {
    const registrar = { roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Names Ltd"]]] as [string, unknown[][]] };
    expect(
      readRegistration("acme.co.uk", { events: [{ eventAction: "registration", eventDate: "2004-05-06T00:00:00Z" }, { eventAction: "expiration", eventDate: "nonsense" }], entities: [registrar] }),
    ).toEqual({ domain: "acme.co.uk", registeredOn: "2004-05-06", expiresOn: null, registrar: "Names Ltd" });
    expect(readRegistration("acme.co.uk", {})).toBeNull();
  });
});

describe("news", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  const story = (title: string, over = {}) => ({ title, url: "https://news.example/a", source: "news.example", publishedAt: "2026-12-20T09:00:00.000Z", ...over });
  const subject = { name: "Solent Marine Insurance Ltd", domain: "solentmarine.example", city: "Southampton", industry: "Insurance" };

  it("reads GDELT's JSON and ordinary RSS", () => {
    expect(readNews('{"articles":[{"url":"https://a.example/x","title":"Hello  there","seendate":"20261220T093000Z","domain":"a.example"},{"title":"no link"},{"url":"javascript:x","title":"bad"}]}')).toEqual([
      { title: "Hello there", url: "https://a.example/x", source: "a.example", publishedAt: "2026-12-20T09:30:00.000Z" },
    ]);
    expect(
      readNews(`<?xml version="1.0"?><rss><channel><item><title>Big &amp; bold - The Echo</title><link>https://e.example/1</link><pubDate>Sun, 20 Dec 2026 09:00:00 GMT</pubDate><source url="https://e.example">The Echo</source></item></channel></rss>`),
    ).toEqual([{ title: "Big & bold", url: "https://e.example/1", source: "The Echo", publishedAt: "2026-12-20T09:00:00.000Z" }]);
    expect(readNews("{}")).toEqual([]);
    expect(readNews("The specified phrase is too short.")).toBeNull();
    expect(readNews("{broken")).toBeNull();
    expect(readNews("")).toBeNull();
  });

  it("searches for the name people say", () => {
    expect(searchName("Solent Marine Insurance Ltd")).toBe("Solent Marine Insurance");
    expect(searchName("Ridley & Vane Architects")).toBe("Ridley & Vane Architects");
    expect(searchName('The "Apex" Group Limited')).toBe("The Apex Group");
    expect(searchName("Limited")).toBe("Limited");
  });

  it("keeps stories that name the company and drops repeats, old ones and others", () => {
    const kept = aboutCompany(
      [
        story("Solent Marine Insurance opens in Hull"),
        story("SOLENT MARINE INSURANCE opens in Hull!"),
        story("Solent marine life thrives; insurance costs rise"),
        story("Solent Marine Insurance wins award", { publishedAt: "2026-12-30T09:00:00.000Z" }),
        story("Solent Marine Insurance founded", { publishedAt: "2020-01-01T00:00:00.000Z" }),
      ],
      subject,
      now,
    );
    expect(kept.map((s) => s.title)).toEqual(["Solent Marine Insurance wins award", "Solent Marine Insurance opens in Hull"]);
  });

  it("is careful with a very common name", () => {
    const apex = { name: "Apex Ltd", domain: "apex.example", city: "Leeds", industry: "IT services" };
    const kept = aboutCompany(
      [
        story("Apex Legends update is out"),
        story("The apex predator of Leeds"),
        story("Leeds firm Apex hires ten"),
        story("Apex moves office", { url: "https://www.apex.example/news" }),
      ],
      apex,
      now,
    );
    expect(kept.map((s) => s.title)).toEqual(["Leeds firm Apex hires ten", "Apex moves office"]);
    expect(aboutCompany([story("Anything")], { ...apex, name: "…" }, now)).toEqual([]);
  });
});
