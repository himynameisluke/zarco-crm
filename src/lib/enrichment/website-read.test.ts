import { load } from "cheerio";
import { describe, expect, it } from "vitest";

import { cleanPhone, cleanText, countryName, findCompanyNumber, normaliseCompanyNumber, readWebsite } from "./website-read";

const url = new URL("https://www.solentmarine.example/");
const read = (html: string, at = url) => readWebsite(load(html), at);

const ld = (data: unknown) => `<script type="application/ld+json">${typeof data === "string" ? data : JSON.stringify(data)}</script>`;

describe("readWebsite", () => {
  it("reads a good page", () => {
    const facts = read(`<!doctype html><html><head>
      <title>Cover for boats &amp; yards | Solent Marine Insurance</title>
      <meta name="description" content="  Marine cover
        for boats &quot;big and small&quot;. ">
      <link rel="icon" href="/fav.png" sizes="16x16">
      <link rel="apple-touch-icon" href="/touch.png" sizes="180x180">
      ${ld({
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "WebSite", name: "Site" },
          {
            "@type": ["InsuranceAgency", "LocalBusiness"],
            name: "Solent Marine Insurance",
            telephone: "+44 23 8000 0000",
            logo: { "@type": "ImageObject", url: "http://cdn.solentmarine.example/logo.png" },
            sameAs: ["https://uk.linkedin.com/company/solent-marine/?trk=x", "https://twitter.com/solentmarine"],
            address: { streetAddress: "1 Quay Road", addressLocality: "Southampton", postalCode: "SO14 1AA", addressCountry: "GB" },
          },
        ],
      })}</head><body><a href="/contact-us">Contact</a><p>Registered in England and Wales. Company number 1234567.</p></body></html>`);
    expect(facts).toMatchObject({
      state: "live",
      name: "Solent Marine Insurance",
      description: 'Marine cover for boats "big and small".',
      phone: "+44 23 8000 0000",
      linkedinUrl: "https://www.linkedin.com/company/solent-marine",
      socials: [
        { network: "LinkedIn", url: "https://www.linkedin.com/company/solent-marine" },
        { network: "X", url: "https://www.x.com/solentmarine" },
      ],
      address: { addressLine: "1 Quay Road", city: "Southampton", postcode: "SO14 1AA", country: "United Kingdom" },
      companyNumber: "01234567",
      contactUrl: "https://www.solentmarine.example/contact-us",
    });
    expect(facts.logos.slice(0, 2)).toEqual([
      "https://www.solentmarine.example/touch.png",
      "https://cdn.solentmarine.example/logo.png",
    ]);
  });

  it("gets what it can from a page with no structured data", () => {
    const facts = read(`<title>Home - Acme Widgets</title><a href="tel:%2B44%201632%20960001">Call</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a><a href="https://facebook.com/acmewidgets/">Us</a>
      <a href="https://www.linkedin.com/in/jane">Jane</a><a href="https://twitter.com/intent/tweet?x">Tweet</a>`);
    expect(facts.name).toBe("Acme Widgets");
    expect(facts.phone).toBe("+44 1632 960001");
    expect(facts.linkedinUrl).toBeNull();
    expect(facts.socials).toEqual([{ network: "Facebook", url: "https://www.facebook.com/acmewidgets" }]);
    expect(facts.address).toBeNull();
    expect(facts.logos).toEqual(["https://www.solentmarine.example/favicon.ico"]);
  });

  it("survives broken HTML, broken structured data and an empty page", () => {
    const facts = read(
      `<html><head><title>Broken <b>Ltd</title><meta name=description content='Still "here"'><div><p><table><tr><a href="http://[bad">x
       ${ld('{"@type":"Organization","name":"Unfinished')}${ld({ "@type": "Organization", name: "Second\nTry", telephone: 12 })}`,
    );
    expect(facts.name).toBe("Second Try");
    expect(facts.description).toBe('Still "here"');
    expect(read("")).toMatchObject({ name: null, description: null, phone: null, state: "live", socials: [] });
    expect(read("\u0000\u0001<<<>>>")).toMatchObject({ phone: null });
  });

  it("does not trust links or text it is given", () => {
    const facts = read(`<title>\u202Eevil\u202C</title>
      <link rel="apple-touch-icon" href="javascript:alert(1)"><link rel="icon" sizes="64x64" href="data:image/png;base64,AA">
      <a href="javascript:alert('contact')">Contact</a><a href="https://evil.example/contact">Contact</a>
      <meta name="description" content="${"long ".repeat(400)}">`);
    expect(facts.name).toBe("evil");
    expect(facts.logos.every((l) => l.startsWith("https://"))).toBe(true);
    expect(facts.contactUrl).toBeNull();
    expect(facts.description!.length).toBeLessThanOrEqual(500);
  });

  it("copes with structured data that is deep, huge or refers to itself by nesting", () => {
    let nested: unknown = { "@type": "Organization", name: "Deep", telephone: "01632 960001" };
    for (let i = 0; i < 2000; i++) nested = { "@graph": [nested] };
    expect(read(ld(nested)).phone).toBeNull();
    expect(read(ld(Array.from({ length: 5000 }, () => ({ "@type": "Organization", telephone: "01632 960001" })))).phone).toBe("01632 960001");
  });

  it("reads a page with very many links without holding everybody else up", () => {
    const before = process.cpuUsage();
    const page = `${'<a href="/x">y</a>'.repeat(40_000)}<a href="https://www.linkedin.com/company/acme">us</a>`;
    expect(read(page).linkedinUrl).toBe("https://www.linkedin.com/company/acme");
    expect(process.cpuUsage(before).user / 1e6).toBeLessThan(5);
  }, 30_000);

  it("tells a parked name and an empty server from a real site", () => {
    expect(read("<title>acme.example</title><body>This domain is for sale. Buy this domain.").state).toBe("parked");
    expect(read("<title>Sold</title>", new URL("https://www.hugedomains.com/domain_profile.cfm?d=acme")).state).toBe("parked");
    expect(read("<title>Welcome to nginx!</title>").state).toBe("placeholder");
    expect(read(`<title>Estate agents</title><p>${"We sell homes. ".repeat(400)} This domain is for sale.`).state).toBe("live");
  });
});

describe("small readers", () => {
  it("finds a company number only when it is clear", () => {
    expect(findCompanyNumber("Registered in England and Wales No. 01234567")).toBe("01234567");
    expect(findCompanyNumber("Registered in Scotland, company number SC 123456.")).toBe("SC123456");
    expect(findCompanyNumber("Company Registration Number: OC301234")).toBe("OC301234");
    expect(findCompanyNumber("Company No: 1234567 Registered office")).toBe("01234567");
    expect(findCompanyNumber("VAT registration number 123456789")).toBeNull();
    expect(findCompanyNumber("Company number 01234567. Parent company number 07654321.")).toBeNull();
    expect(findCompanyNumber("Call 01234567")).toBeNull();
  });
  it("writes company numbers one way", () => {
    expect(normaliseCompanyNumber(" 123 ")).toBe("00000123");
    expect(normaliseCompanyNumber("sc 123456")).toBe("SC123456");
    expect(normaliseCompanyNumber("IP12345R")).toBe("IP12345R");
    for (const bad of ["", null, "0", "123456789", "../x", "SC12"]) expect(normaliseCompanyNumber(bad)).toBeNull();
  });
  it("cleans phones, text and countries", () => {
    expect(cleanPhone("Tel: (01632) 960-001")).toBe("(01632) 960-001");
    for (const bad of ["", "12", "0000000000", "call us", "123456789012345678"]) expect(cleanPhone(bad)).toBeNull();
    expect(cleanText("  a\n\tb\u0000c ")).toBe("a b c");
    expect(cleanText({})).toBeNull();
    expect(countryName("uk")).toBe("United Kingdom");
    expect(countryName("FR")).toBe("France");
    expect(countryName("Germany")).toBe("Germany");
    expect(countryName("ZZ1")).toBe("ZZ1");
  });
});
