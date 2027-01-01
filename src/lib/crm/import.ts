import type { z } from "zod";

import { formErrors } from "@/lib/forms";

import { contactSchema, type ContactInput } from "./contacts-form";
import { customInputName, readCustomValue, type CustomField, type CustomValues } from "./custom-fields-values";
import { companySchema, type CompanyInput } from "./organizations-form";
import { COMPANY_KINDS, LEAD_SOURCES, LIFECYCLE_STAGES } from "./vocabulary";

// Reading a spreadsheet of contacts or companies. Pure, and run twice on every
// row: in the browser for the preview, and on the server before it is saved.

export type ImportEntity = "contacts" | "organizations";
export type ImportField = { key: string; label: string; /** Headings it goes by, as normalised by headingKey. */ aliases: string[] };

/** The fields a column can go into. The headings of our own export are all here or in IGNORED. */
const CONTACT_FIELDS: ImportField[] = [
  { key: "fullName", label: "Full name", aliases: ["name", "contact", "contactname", "person", "displayname"] },
  { key: "firstName", label: "First name", aliases: ["first", "forename", "givenname"] },
  { key: "lastName", label: "Last name", aliases: ["last", "surname", "familyname"] },
  { key: "email", label: "Email", aliases: ["emailaddress", "mail", "workemail", "email1value", "primaryemail", "businessemail"] },
  { key: "phone", label: "Phone", aliases: ["phonenumber", "telephone", "tel", "mobile", "mobilephone", "mobilenumber", "workphone", "businessphone", "directdial", "phone1value"] },
  { key: "title", label: "Job title", aliases: ["title", "role", "position", "jobrole"] },
  { key: "company", label: "Company", aliases: ["companyname", "organisation", "organization", "organisationname", "organizationname", "account", "accountname", "employer", "business"] },
  { key: "companyDomain", label: "Company domain", aliases: ["domain", "website", "companywebsite", "companyurl", "companydomainname"] },
  { key: "lifecycleStage", label: "Stage", aliases: ["lifecyclestage", "status", "leadstatus", "contactstatus"] },
  { key: "leadSource", label: "Source", aliases: ["leadsource", "originalsource"] },
  { key: "location", label: "Location", aliases: ["city", "town", "region", "country", "address"] },
  { key: "linkedinUrl", label: "LinkedIn", aliases: ["linkedinurl", "linkedinprofile", "personlinkedinurl", "url", "profileurl"] },
  { key: "tags", label: "Tags", aliases: ["tag", "labels", "groups"] },
  { key: "owner", label: "Owner", aliases: ["contactowner", "accountowner", "assignedto"] },
  { key: "notes", label: "Notes", aliases: ["note", "comments", "comment", "description"] },
];
const COMPANY_FIELDS: ImportField[] = [
  { key: "name", label: "Company", aliases: ["name", "companyname", "organisation", "organization", "organisationname", "organizationname", "account", "accountname", "business"] },
  { key: "domain", label: "Domain", aliases: ["companydomain", "companydomainname", "emaildomain"] },
  { key: "website", label: "Website", aliases: ["url", "web", "companywebsite", "websiteurl"] },
  { key: "kind", label: "Kind", aliases: ["type", "companytype", "status", "lifecyclestage"] },
  { key: "industry", label: "Industry", aliases: ["sector"] },
  { key: "employeeCount", label: "Employees", aliases: ["employeecount", "numberofemployees", "headcount", "companysize", "size"] },
  { key: "annualRevenuePence", label: "Annual revenue", aliases: ["revenue", "turnover"] },
  { key: "phone", label: "Phone", aliases: ["phonenumber", "telephone", "tel", "companyphone", "switchboard"] },
  { key: "addressLine", label: "Address", aliases: ["street", "streetaddress", "address1", "addressline1"] },
  { key: "city", label: "Town", aliases: ["city", "townorcity"] },
  { key: "postcode", label: "Postcode", aliases: ["postalcode", "zip", "zipcode"] },
  { key: "country", label: "Country", aliases: ["countryregion"] },
  { key: "companyNumber", label: "Company number", aliases: ["companynumber", "registrationnumber", "companyregistrationnumber", "crn"] },
  { key: "linkedinUrl", label: "LinkedIn", aliases: ["linkedinurl", "companylinkedinurl", "linkedincompanypage"] },
  { key: "leadSource", label: "Source", aliases: ["leadsource", "originalsource"] },
  { key: "tags", label: "Tags", aliases: ["tag", "labels"] },
  { key: "owner", label: "Owner", aliases: ["companyowner", "accountowner", "assignedto"] },
  { key: "description", label: "Description", aliases: ["about", "whattheydo"] },
  { key: "notes", label: "Notes", aliases: ["note", "comments", "comment"] },
];

export function importFields(entity: ImportEntity, custom: readonly CustomField[]): ImportField[] {
  return [
    ...(entity === "contacts" ? CONTACT_FIELDS : COMPANY_FIELDS),
    ...custom.map((f) => ({ key: customInputName(f.key), label: f.label, aliases: [headingKey(f.label)] })),
  ];
}

const headingKey = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Which field each column goes into, "" for none. A heading that is exactly a
 * field's label beats one that is another name for it, and no field is given
 * two columns.
 */
export function guessColumns(headings: readonly string[], fields: readonly ImportField[]): string[] {
  const guess = headings.map(() => "");
  const passes = [
    (f: ImportField, key: string) => headingKey(f.label) === key || f.key.toLowerCase() === key,
    (f: ImportField, key: string) => f.aliases.includes(key),
  ];
  for (const matches of passes) {
    headings.forEach((heading, i) => {
      const key = headingKey(heading);
      if (guess[i] || !key) return;
      guess[i] = fields.find((f) => !guess.includes(f.key) && matches(f, key))?.key ?? "";
    });
  }
  return guess;
}

/** Whether the first row names the columns. A row with an address in it is a person, not a heading. */
export const looksLikeHeadings = (row: readonly string[]) => !row.some((cell) => cell.includes("@") || /\d{5}/.test(cell));

/** One row as sent to the server: what is under each chosen column. Empty cells are left out. */
export type ImportRow = { n: number; cells: Record<string, string> };

export function toImportRow(n: number, row: readonly string[], columns: readonly string[]): ImportRow {
  const cells: Record<string, string> = {};
  columns.forEach((key, i) => {
    // Our export puts an apostrophe before anything a spreadsheet would run. Take it off again.
    const text = (row[i] ?? "").replaceAll("\0", "").replace(/^'(?=[=+\-@])/, "").trim();
    if (key && text && !cells[key]) cells[key] = text.slice(0, LONGEST_CELL);
  });
  return { n, cells };
}

export type ReadRow<Values> = {
  values: Values | null;
  custom: CustomValues;
  owner: string | null;
  /** Anything here and the row is not imported. */
  errors: string[];
  /** The row is imported without these. */
  warnings: string[];
};

/** Turns what people write into what is stored: "In a deal" into "opportunity". Unknown words are left as they are. */
function storedTerm(terms: ReadonlyArray<{ value: string; label: string }>, text: string): string {
  const wanted = headingKey(text);
  return terms.find((t) => headingKey(t.label) === wanted || headingKey(t.value) === wanted)?.value ?? text;
}

/** "31/12/2026" as "2026-12-31", which is how a British spreadsheet writes it. */
function isoDate(text: string): string {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : text;
}

function readCustom(cells: Record<string, string>, fields: readonly CustomField[]) {
  const custom: CustomValues = {};
  const warnings: string[] = [];
  for (const field of fields) {
    const text = cells[customInputName(field.key)];
    if (!text) continue;
    const result = readCustomValue(field, field.type === "date" ? isoDate(text) : text);
    if ("error" in result) warnings.push(`${field.label} left out: “${short(text)}”. ${result.error}`);
    else custom[field.key] = result.value;
  }
  return { custom, warnings };
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/** Parses with a form's schema. A bad value in a field the record can do without is dropped with a warning. */
function parseLeniently<Schema extends z.ZodType>(
  schema: Schema,
  input: Record<string, string>,
  needed: readonly string[],
  labels: readonly ImportField[],
): { values: z.infer<Schema> | null; errors: string[]; warnings: string[] } {
  const first = schema.safeParse(input);
  if (first.success) return { values: first.data, errors: [], warnings: [] };
  const problems = Object.entries(formErrors(first.error).fieldErrors ?? {});
  const errors = problems
    .filter(([key]) => needed.includes(key))
    .map(([key, message]) => (input[key] ? `“${short(input[key])}”: ${message}` : message));
  if (errors.length > 0) return { values: null, errors, warnings: [] };
  const rest = { ...input };
  const warnings = problems.map(([key, message]) => {
    delete rest[key];
    return `${labels.find((f) => f.key === key)?.label ?? key} left out: “${short(input[key] ?? "")}”. ${message}`;
  });
  const second = schema.safeParse(rest);
  return second.success
    ? { values: second.data, errors: [], warnings }
    : { values: null, errors: ["This row could not be read"], warnings: [] };
}

export type ReadContact = ReadRow<ContactInput> & { company: string | null; companyDomain: string | null };

export function readContactRow({ cells }: ImportRow, fields: readonly CustomField[]): ReadContact {
  const { fullName, company, companyDomain, owner, ...input } = Object.fromEntries(
    Object.entries(cells).filter(([key]) => !key.startsWith("custom.")),
  );
  if (fullName && !input.firstName && !input.lastName) {
    // "Gallagher, Tom" is how some address books write it.
    const [last, first] = fullName.split(/,\s*/);
    const words = (first ? `${first} ${last}` : fullName).split(/\s+/);
    input.firstName = words[0];
    if (words.length > 1) input.lastName = words.slice(1).join(" ");
  }
  if (input.lifecycleStage) input.lifecycleStage = storedTerm(LIFECYCLE_STAGES, input.lifecycleStage);
  if (input.leadSource) input.leadSource = storedTerm(LEAD_SOURCES, input.leadSource);
  const parsed = parseLeniently(contactSchema, input, ["firstName", "lastName", "email"], CONTACT_FIELDS);
  const custom = readCustom(cells, fields);
  return {
    values: parsed.values,
    custom: custom.custom,
    owner: owner ?? null,
    company: company?.slice(0, 200) ?? null,
    companyDomain: companyDomain ?? null,
    errors: parsed.errors,
    warnings: [...parsed.warnings, ...custom.warnings],
  };
}

export function readCompanyRow({ cells }: ImportRow, fields: readonly CustomField[]): ReadRow<CompanyInput> {
  const { owner, ...input } = Object.fromEntries(Object.entries(cells).filter(([key]) => !key.startsWith("custom.")));
  if (input.kind) input.kind = storedTerm(COMPANY_KINDS, input.kind);
  if (input.leadSource) input.leadSource = storedTerm(LEAD_SOURCES, input.leadSource);
  // Most lists have a website and no domain, and the domain is what people are matched by.
  if (!input.domain && input.website && !/linkedin|facebook|twitter|instagram/i.test(input.website)) input.domain = input.website;
  const parsed = parseLeniently(companySchema, input, ["name"], COMPANY_FIELDS);
  const custom = readCustom(cells, fields);
  return {
    values: parsed.values,
    custom: custom.custom,
    owner: owner ?? null,
    errors: parsed.errors,
    warnings: [...parsed.warnings, ...custom.warnings],
  };
}

/** What to do with a row that is in the CRM already. */
export const IMPORT_POLICIES = [
  { value: "fill", label: "Fill in what is blank", hint: "Keeps what is here and adds what is missing" },
  { value: "overwrite", label: "Replace with the file", hint: "The file wins. Empty cells change nothing" },
  { value: "skip", label: "Leave as they are", hint: "Only adds new ones" },
] as const;
export type ImportPolicy = (typeof IMPORT_POLICIES)[number]["value"];

/** What changes on a record that is here already, or null if nothing does. Tags are only ever added. */
export function importChanges(
  existing: Record<string, unknown> & { tags: string[]; custom: unknown },
  incoming: Record<string, unknown> & { tags?: string[] },
  custom: CustomValues,
  policy: Exclude<ImportPolicy, "skip">,
): Record<string, unknown> | null {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  const changes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "tags" || blank(value) || existing[key] === value) continue;
    if (policy === "overwrite" || blank(existing[key])) changes[key] = value;
  }
  const tags = [...new Set([...existing.tags, ...(incoming.tags ?? [])])].slice(0, 20);
  if (tags.length > existing.tags.length) changes.tags = tags;
  const before = (existing.custom ?? {}) as CustomValues;
  const added = Object.entries(custom).filter(
    ([key, value]) => !blank(value) && before[key] !== value && (policy === "overwrite" || blank(before[key])),
  );
  if (added.length > 0) changes.custom = { ...before, ...Object.fromEntries(added) };
  return Object.keys(changes).length > 0 ? changes : null;
}

export type ImportOutcome = {
  n: number;
  result: "added" | "updated" | "unchanged" | "skipped" | "failed";
  /** Why it failed, or what was left out. */
  message?: string;
};

const CHUNK_ROWS = 250;
/** A server action takes at most 1 MB. */
const CHUNK_BYTES = 500_000;
/** Longer than any field may be, so that a cell this long is still reported as too long. */
const LONGEST_CELL = 20_001;

/** Splits the rows into pieces small enough for one request each. */
export function chunkRows(rows: readonly ImportRow[]): ImportRow[][] {
  const chunks: ImportRow[][] = [];
  const encoder = new TextEncoder();
  let size = 0;
  for (const row of rows) {
    const length = encoder.encode(JSON.stringify(row)).length;
    const current = chunks.at(-1);
    if (!current || current.length >= CHUNK_ROWS || size + length > CHUNK_BYTES) {
      chunks.push([row]);
      size = length;
    } else {
      current.push(row);
      size += length;
    }
  }
  return chunks;
}

/** Rows whose email address is on an earlier row too, with the number of that row. */
export function repeatedEmails(rows: readonly ImportRow[]): Map<number, number> {
  const first = new Map<string, number>();
  const repeats = new Map<number, number>();
  for (const { n, cells } of rows) {
    const email = cells.email?.toLowerCase();
    if (!email) continue;
    if (first.has(email)) repeats.set(n, first.get(email)!);
    else first.set(email, n);
  }
  return repeats;
}

/** The text of a file, however it was saved. Excel on Windows still writes its own old encoding. */
export function decodeFile(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
