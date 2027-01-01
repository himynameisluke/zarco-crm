import { describe, expect, it } from "vitest";

import { toCsv } from "@/lib/csv";

import type { CustomField } from "./custom-fields-values";
import {
  chunkRows,
  decodeFile,
  guessColumns,
  importChanges,
  importFields,
  looksLikeHeadings,
  readCompanyRow,
  readContactRow,
  toImportRow,
  withoutSeparatorLine,
} from "./import";

const FIELDS: CustomField[] = [
  { id: "1", key: "seats", label: "Seats", type: "number", options: [] },
  { id: "2", key: "signed", label: "Signed on", type: "date", options: [] },
];
const contact = (cells: Record<string, string>) => readContactRow({ n: 2, cells }, FIELDS);
const company = (cells: Record<string, string>) => readCompanyRow({ n: 2, cells }, FIELDS);

describe("guessing columns", () => {
  const contactFields = importFields("contacts", FIELDS);

  it("knows every heading of our own export, and leaves out what cannot be set", () => {
    const headings = [
      "First name", "Last name", "Email", "Phone", "Job title", "Company", "Company domain", "Stage", "Source",
      "Location", "LinkedIn", "Tags", "Owner", "Score", "Open deals", "Last contacted", "Last reply", "Added", "Notes", "Seats",
    ];
    expect(guessColumns(headings, contactFields)).toEqual([
      "firstName", "lastName", "email", "phone", "title", "company", "companyDomain", "lifecycleStage", "leadSource",
      "location", "linkedinUrl", "tags", "owner", "", "", "", "", "", "notes", "custom.seats",
    ]);
    const companyHeadings = [
      "Company", "Domain", "Website", "Kind", "Industry", "Employees", "Annual revenue", "Phone", "Address", "Town",
      "Postcode", "Country", "Company number", "LinkedIn", "Source", "Tags", "Owner", "People", "Open deals",
      "Open pipeline", "Won", "Last contacted", "Added", "Description", "Notes",
    ];
    const guess = guessColumns(companyHeadings, importFields("organizations", []));
    expect(companyHeadings.filter((_, i) => !guess[i])).toEqual(["People", "Open deals", "Open pipeline", "Won", "Last contacted", "Added"]);
  });

  it("reads other people's headings and never uses a field twice", () => {
    expect(guessColumns(["E-mail Address", "Email", "SURNAME", "Organisation", "", "???"], contactFields)).toEqual([
      "", "email", "lastName", "company", "", "",
    ]);
  });

  it("tells headings from a first row of data", () => {
    expect(looksLikeHeadings(["Name", "Email"])).toBe(true);
    expect(looksLikeHeadings(["Jo", "jo@acme.test"])).toBe(false);
  });
});

describe("reading a contact row", () => {
  it("splits a full name and translates labels", () => {
    expect(contact({ fullName: "Tom van der Berg", lifecycleStage: "In a deal", leadSource: "they got in touch" }).values).toMatchObject({
      firstName: "Tom", lastName: "van der Berg", lifecycleStage: "opportunity", leadSource: "inbound",
    });
    expect(contact({ fullName: "Gallagher, Tom" }).values).toMatchObject({ firstName: "Tom", lastName: "Gallagher" });
    expect(contact({ fullName: "Ignored", firstName: "Zoë" }).values?.firstName).toBe("Zoë");
  });

  it("refuses a row with no name, or an address that is not one", () => {
    expect(contact({ phone: "020" }).errors).toEqual(["Give a name or an email address"]);
    expect(contact({ firstName: "Jo", email: "jo at acme" })).toMatchObject({
      values: null,
      errors: ["“jo at acme”: That is not an email address"],
    });
  });

  it("keeps the row and drops a value it can do without", () => {
    const row = contact({ firstName: "Jo", linkedinUrl: "javascript:alert(1)", lifecycleStage: "Hot", "custom.seats": "many", "custom.signed": "31/12/2026" });
    expect(row.errors).toEqual([]);
    expect(row.values).toEqual({ firstName: "Jo" });
    expect(row.custom).toEqual({ signed: "2026-12-31" });
    expect(row.warnings).toEqual([
      "Stage left out: “Hot”. Choose one from the list",
      "LinkedIn left out: “javascript:alert(1)”. That is not a web address",
      "Seats left out: “many”. Enter a number, such as 1250 or 12.5",
    ]);
  });
});

describe("reading a company row", () => {
  it("takes the domain from the website", () => {
    expect(company({ name: "Acme", website: "www.acme.co.uk/home", kind: "Former customer" }).values).toMatchObject({
      domain: "acme.co.uk", website: "https://www.acme.co.uk/home", kind: "former",
    });
    for (const website of ["https://linkedin.com/company/acme", "https://x.com/acme", "gmail.com", "sites.google.com/acme"]) {
      expect(company({ name: "Acme", website }).values).not.toHaveProperty("domain");
    }
    expect(company({ name: "Acme", website: "acme.wixsite.com" }).values).toMatchObject({ domain: "acme.wixsite.com" });
  });

  it("leaves out a domain that anyone can use", () => {
    const row = company({ name: "Acme", domain: "gmail.com" });
    expect(row.values).not.toHaveProperty("domain");
    expect(row.warnings).toEqual(["Domain left out: “gmail.com”. Anyone can use gmail.com, so it cannot be this company's domain"]);
    expect(company({ website: "acme.test" }).errors).toEqual(["Give the company a name"]);
  });
});

describe("numbers in a file", () => {
  it("are read when the commas mark thousands, and left out when they could mean something else", () => {
    const row = company({ name: "Acme", employeeCount: "1,250", annualRevenuePence: "£1,250.50" });
    expect(row.warnings).toEqual([]);
    expect(row.values).toMatchObject({ employeeCount: 1250, annualRevenuePence: 125_050 });
    const unclear = company({ name: "Acme", employeeCount: "12,5", annualRevenuePence: "1234,50" });
    expect(unclear.values).not.toHaveProperty("employeeCount");
    expect(unclear.values).not.toHaveProperty("annualRevenuePence");
    expect(unclear.warnings).toEqual([
      "Employees left out: “12,5”. Enter a whole number, such as 250",
      "Annual revenue left out: “1234,50”. Enter an amount, such as 12500 or 12,500.50",
    ]);
    expect(contact({ firstName: "Jo", "custom.seats": "12,5" }).warnings).toEqual(["Seats left out: “12,5”. Enter a number, such as 1250 or 12.5"]);
  });
});

describe("changing a record that is here already", () => {
  const existing = { firstName: "Jo", phone: null, title: "", tags: ["vip"], custom: { seats: 5 } };
  const incoming = { firstName: "Joanna", phone: "020", title: "CTO", email: null, tags: ["vip", "expo"] };

  it("fills in blanks only", () => {
    expect(importChanges(existing, incoming, { seats: 9, region: "North" }, "fill")).toEqual({
      phone: "020", title: "CTO", tags: ["vip", "expo"], custom: { seats: 5, region: "North" },
    });
  });

  it("overwrites with the file, but never with an empty cell", () => {
    expect(importChanges(existing, incoming, { seats: 9 }, "overwrite")).toEqual({
      firstName: "Joanna", phone: "020", title: "CTO", tags: ["vip", "expo"], custom: { seats: 9 },
    });
  });

  it("says when there is nothing to do, so a retry changes nothing", () => {
    expect(importChanges({ ...existing, phone: "020" }, { phone: "020", tags: ["vip"] }, { seats: 5 }, "overwrite")).toBeNull();
  });
});

describe("files and chunks", () => {
  it("takes off a first line that only names the separator", () => {
    expect(withoutSeparatorLine("\uFEFFsep=;\r\nName;Email\r\n")).toEqual({ text: "Name;Email\r\n", separator: ";" });
    expect(withoutSeparatorLine('"sep=,"\nName,Email')).toEqual({ text: "Name,Email", separator: "," });
    expect(withoutSeparatorLine("sep=\t\nName\tEmail")).toEqual({ text: "Name\tEmail", separator: "\t" });
    expect(withoutSeparatorLine("\uFEFFSeparate;Email")).toEqual({ text: "Separate;Email" });
  });

  it("gets back exactly what the export wrote, formulas included", () => {
    expect(toCsv(["Title"], [["=SUM(A1)"]])).toBe("Title\r\n'=SUM(A1)");
    expect(toImportRow(2, ["'=SUM(A1)", "'Arry", " x "], ["title", "firstName", "lastName"]).cells).toEqual({
      title: "=SUM(A1)", firstName: "'Arry", lastName: "x",
    });
  });

  it("reads UTF-8, Excel's old encoding and UTF-16", () => {
    expect(decodeFile(new TextEncoder().encode("Zoë 🎉"))).toBe("Zoë 🎉");
    expect(decodeFile(new Uint8Array([0x5a, 0x6f, 0xeb]))).toBe("Zoë");
    expect(decodeFile(new Uint8Array([0xff, 0xfe, 0x5a, 0x00, 0xeb, 0x00]))).toBe("Zë");
  });

  it("keeps each chunk small enough for one request, in order and with nothing lost", () => {
    const rows = Array.from({ length: 5000 }, (_, n) => ({ n, cells: { firstName: `N${n}` } }));
    const chunks = chunkRows(rows);
    expect(chunks).toHaveLength(20);
    expect(chunks.flat()).toEqual(rows);
    const long = Array.from({ length: 30 }, (_, n) => ({ n, cells: { notes: "x".repeat(20_000) } }));
    expect(chunkRows(long).every((c) => JSON.stringify(c).length < 520_000)).toBe(true);
    const wide = Array.from({ length: 30 }, (_, n) => ({ n, cells: { notes: "漢".repeat(20_000) } }));
    expect(chunkRows(wide).every((c) => Buffer.byteLength(JSON.stringify(c)) < 520_000)).toBe(true);
    expect(chunkRows([])).toEqual([]);
  });
});
