import type { ContactInput } from "./contacts-form";
import { mergeCustom, type CustomValues } from "./custom-fields-values";
import { importChanges, type ImportOutcome, type ImportPolicy, type ReadContact, type ReadRow } from "./import";
import { personKey } from "./merge-similar";
import { contactName } from "./names";
import type { CompanyInput } from "./organizations-form";
import { companyKey, namesAgree, ownDomain, sameKeys, workDomain } from "./organizations-names";
import { normaliseTags } from "./vocabulary";

// What an import does with each row. Pure, and the only place that decides:
// the preview runs it in the browser and the import runs it on the server, so
// what one says is what the other does.

export type ImportSettings = {
  /** Made up in the browser when the import starts, and the same for every chunk. */
  batchId: string;
  policy: ImportPolicy;
  /** Owner of new records when the file does not say. */
  ownerId: string | null;
  /** Put on every record the import adds or changes. */
  tags: string[];
  /** Add companies that are not here yet. Contacts only. */
  createCompanies: boolean;
};
type Rules = Omit<ImportSettings, "batchId">;
type Member = { id: string; name: string; email: string | null };

/** A record that is here already, with at least the fields the file has. `at` is its age, in microseconds. */
type Known = { id: string; at: number };
export type KnownCompany = Known & { name: string; domain: string | null } & Record<string, unknown>;
export type KnownContact = Known & {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  organizationId: string | null;
  tags: string[];
  custom: unknown;
} & Record<string, unknown>;
export type KnownRecords = { companies: KnownCompany[]; contacts: KnownContact[] };

/** What to look up to tell which of some rows are here already. */
export type ImportLookup = {
  emails: string[];
  /** Names, as personKey(), of people with no address in the file. */
  people: string[];
  /** Names of companies, as companyKey(). */
  companies: string[];
  domains: string[];
};

export type RowPlan<Values> = {
  n: number;
  result: ImportOutcome["result"];
  /** Why it is not imported, or what is left out. */
  notes: string[];
  /** What it goes into, if that is not new. `row` when that is an earlier row of this file. */
  match?: { id: string; name: string; row?: number };
  insert?: { id: string; values: Values & { ownerId: string | null; custom: CustomValues; tags: string[] } };
  update?: { id: string; changes: Record<string, unknown> };
  /** A company to add first. Contacts only. */
  newCompany?: NewCompany;
  /** The company a contact goes under, when the file does not call it that. */
  under?: string;
};
type NewCompany = { id: string; name: string; domain: string | null; ownerId: string | null; tags: string[] };
type Row<Read> = Read & { n: number };
/** Makes the id of a record a row adds. The server's is the same each time, so that a chunk can be sent again. */
type NewId = (kind: string) => string;

const unique = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => Boolean(v)))];

export function contactLookup(rows: readonly ReadContact[]): ImportLookup {
  const good = rows.filter((r) => r.values);
  return {
    emails: unique(good.map((r) => r.values!.email)),
    people: unique(good.filter((r) => !r.values!.email).map((r) => personKey(names(r.values!)))),
    companies: unique(good.map((r) => r.company && companyKey(r.company))),
    domains: unique(good.flatMap((r) => [ownDomain(r.companyDomain), workDomain(r.values!.email)])),
  };
}

export function companyLookup(rows: ReadonlyArray<ReadRow<CompanyInput>>): ImportLookup {
  const good = rows.flatMap((r) => r.values ?? []);
  return { emails: [], people: [], companies: unique(good.map((v) => companyKey(v.name))), domains: unique(good.map((v) => v.domain)) };
}

const names = (values: { firstName?: string | null; lastName?: string | null }) => ({
  firstName: values.firstName ?? null,
  lastName: values.lastName ?? null,
});

/**
 * Whether two names at one address can be one person: "J Smith" and "Jo
 * Smith", "Ann" and "Ann Ames", or no name at all. "Ann Ames" and "Bob Barr" at
 * info@ are two people.
 */
export function canBeOnePerson(a: Parameters<typeof personKey>[0], b: Parameters<typeof personKey>[0]): boolean {
  const [x, y] = [personKey(a), personKey(b)];
  if (!x || !y || sameKeys(x, y)) return true;
  const [fewer, more] = [x.split(" "), y.split(" ")].sort((p, q) => p.length - q.length);
  const left = [...more];
  return fewer.every((word) => {
    const at = left.findIndex((other) => other.startsWith(word) || word.startsWith(other));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

/** What is here, by keys that can change as the file is read. Rows add to it, so that a later row finds them. */
function shelf<T extends Known>(known: readonly T[], keysOf: (record: T) => string[]) {
  const entries = new Map<string, { record: T; keys: string[] }>();
  const byKey = new Map<string, Set<string>>();
  const rowOf = new Map<string, number>();
  const put = (record: T) => {
    const keys = keysOf(record);
    entries.set(record.id, { record, keys });
    for (const key of keys) {
      const ids = byKey.get(key);
      if (ids) ids.add(record.id);
      else byKey.set(key, new Set([record.id]));
    }
  };
  known.forEach(put);
  return {
    get: (id: string | undefined) => (id ? entries.get(id)?.record : undefined),
    /** The row of this file that added it. */
    row: (id: string) => rowOf.get(id),
    size: (key: string) => byKey.get(key)?.size ?? 0,
    /** Everything with the key, oldest first, so that where two match a row it is always the same one. */
    at: (key: string): T[] =>
      [...(byKey.get(key) ?? [])]
        .flatMap((id) => entries.get(id) ?? [])
        .filter((e) => e.keys.includes(key))
        .map((e) => e.record)
        .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)),
    add(record: T, row: number) {
      rowOf.set(record.id, row);
      put(record);
    },
    change: (id: string, changes: Record<string, unknown>) => put({ ...entries.get(id)!.record, ...changes }),
  };
}

/** Younger than anything that was here before. */
const NEW = Number.MAX_SAFE_INTEGER;

/** Finds companies. A domain counts only where the names agree: a group shares one, and so do a web host's customers. */
function companyShelf(known: readonly KnownCompany[]) {
  const shelved = shelf(known, (c) => {
    const domain = ownDomain(c.domain);
    return [`name ${companyKey(c.name)}`, ...(domain ? [`domain ${domain}`] : [])];
  });
  const onDomain = (domain: string | null) => (domain ? shelved.at(`domain ${domain}`) : []);
  return {
    ...shelved,
    /** Whose domain it is, whatever they are called. */
    owner: (domain: string | null): KnownCompany | undefined => onDomain(domain)[0],
    find: (name: string, domain: string | null): KnownCompany | undefined =>
      onDomain(domain).find((c) => namesAgree(c.name, name)) ?? shelved.at(`name ${companyKey(name)}`)[0],
  };
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/** The owner a row names, by address or by name. */
function findOwner(members: readonly Member[], text: string | null): { id?: string; note?: string } {
  if (!text) return {};
  const wanted = text.trim().toLowerCase();
  const member = members.find((m) => m.email?.toLowerCase() === wanted || m.name.toLowerCase() === wanted);
  return member ? { id: member.id } : { note: `Owner left out: nobody here is called “${short(text)}”` };
}

const notEmpty = (notes: Array<string | undefined>) => notes.filter((n): n is string => Boolean(n));

/** An address with more people than this is nobody's own, so only a name that is the same counts there. */
const SHARED_BY = 20;

/** Plans contact rows, one after the other: each call counts on the ones before it. */
export function contactPlanner(known: KnownRecords, rules: Rules, members: readonly Member[], newId: NewId) {
  const companies = companyShelf(known.companies);
  const nameKey = (person: ReturnType<typeof names>, companyId: string | null) => `name ${personKey(person)}|${companyId ?? ""}`;
  const people = shelf(known.contacts, (c) => {
    const email = c.email?.toLowerCase();
    return [nameKey(c, c.organizationId), ...(email ? [`email ${email}`, `both ${email}|${personKey(c)}`] : [])];
  });

  /** The company a row names. With no name, the one that owns the domain it gives or their email's. */
  function companyFor(row: ReadContact, ownerId: string | null): { found?: KnownCompany; add?: NewCompany; note?: string } {
    const given = ownDomain(row.companyDomain);
    const byAddress = workDomain(row.values?.email);
    if (!row.company) return { found: companies.owner(given) ?? companies.owner(byAddress) };
    const found = companies.find(row.company, given);
    if (found) return { found };
    if (!rules.createCompanies) return { note: `Company left out: “${short(row.company)}” is not here` };
    // A domain belongs to one company. If another has it, this one goes without.
    const domain = given ?? byAddress;
    return {
      add: {
        id: newId(`company:${companyKey(row.company)}`),
        name: row.company,
        domain: companies.owner(domain) ? null : domain,
        ownerId,
        tags: rules.tags,
      },
    };
  }

  /** At a shared address, the one with that name, or whose name can be theirs. */
  function personAt(email: string, name: ReturnType<typeof names>): KnownContact | undefined {
    const [same] = people.at(`both ${email}|${personKey(name)}`);
    if (same || people.size(`email ${email}`) > SHARED_BY) return same;
    return people
      .at(`email ${email}`)
      .filter((c) => canBeOnePerson(c, name))
      // By name and not by age: which row of a file was saved first is chance.
      .sort((a, b) => personKey(a).localeCompare(personKey(b)))[0];
  }

  function sharedWith(email: string): string[] {
    const others = people.size(`email ${email}`);
    if (others === 0) return [];
    if (others > SHARED_BY) return [`Has the same address as ${others.toLocaleString("en-GB")} others`];
    const [other] = people.at(`email ${email}`);
    const at = people.row(other.id);
    return [`Has the same address as ${contactName(other)}${at ? ` in row ${at}` : ""}`];
  }

  return (row: Row<ReadContact>): RowPlan<ContactInput> => {
    const { n, values } = row;
    if (!values) return { n, result: "failed", notes: row.errors };
    const id = newId(`contact:${n}`);
    const owner = findOwner(members, row.owner);
    const ownerId = owner.id ?? rules.ownerId;
    // This chunk was saved before, and its answer got lost.
    if (people.get(id) && people.row(id) === undefined) return { n, result: "added", notes: row.warnings, match: { id, name: "" } };

    const company = companyFor(row, ownerId);
    const companyId = company.found?.id ?? company.add?.id;
    const person = names(values);
    const match = values.email ? personAt(values.email, person) : people.at(nameKey(person, companyId ?? null))[0];
    const notes = notEmpty([...row.warnings, owner.note, company.note]);
    const incoming = {
      ...values,
      ...(companyId && { organizationId: companyId }),
      ...(owner.id && { ownerId: owner.id }),
      tags: normaliseTags([...(values.tags ?? []), ...rules.tags]),
    };
    const place = (organizationId: unknown): Pick<RowPlan<never>, "newCompany" | "under"> => {
      // A company is added only for somebody who goes under it.
      if (!companyId || organizationId !== companyId) return {};
      if (company.add) {
        companies.add({ ...company.add, at: NEW }, n);
        return { newCompany: company.add };
      }
      return companyKey(company.found!.name) === companyKey(row.company ?? "") ? {} : { under: company.found!.name };
    };

    if (!match) {
      if (values.email) notes.push(...sharedWith(values.email));
      const record = { ...incoming, ownerId, custom: mergeCustom({}, row.custom) };
      const placed = place(incoming.organizationId);
      people.add({ organizationId: null, lifecycleStage: "lead", ...person, ...record, email: values.email ?? null, id, at: NEW }, n);
      return { n, result: "added", notes, insert: { id, values: record }, ...placed };
    }
    const found = { id: match.id, name: contactName(match), row: people.row(match.id) };
    if (rules.policy === "skip") return { n, result: "skipped", notes: [], match: found };
    const changes = importChanges(match, incoming, row.custom, rules.policy);
    if (!changes) return { n, result: "unchanged", notes, match: found };
    const placed = place(changes.organizationId);
    people.change(match.id, changes);
    return { n, result: "updated", notes, match: found, update: { id: match.id, changes }, ...placed };
  };
}

/** Plans company rows, one after the other: each call counts on the ones before it. */
export function companyPlanner(known: KnownRecords, rules: Rules, members: readonly Member[], newId: NewId) {
  const companies = companyShelf(known.companies);

  return (row: Row<ReadRow<CompanyInput>>): RowPlan<CompanyInput> => {
    const { n, values } = row;
    if (!values) return { n, result: "failed", notes: row.errors };
    const id = newId(`organization:${n}`);
    const owner = findOwner(members, row.owner);
    const notes = notEmpty([...row.warnings, owner.note]);
    // This chunk was saved before, and its answer got lost.
    if (companies.get(id) && companies.row(id) === undefined) return { n, result: "added", notes, match: { id, name: values.name } };

    const incoming = {
      ...values,
      ...(owner.id && { ownerId: owner.id }),
      tags: normaliseTags([...(values.tags ?? []), ...rules.tags]),
    };
    const match = companies.find(values.name, values.domain ?? null);
    const holder = companies.owner(values.domain ?? null);
    if (holder && holder.id !== match?.id && match?.domain !== values.domain) {
      // A domain belongs to one company, and mail is matched by it.
      delete incoming.domain;
      notes.push(`Domain left out: ${values.domain} is ${holder.name}’s`);
    }
    if (!match) {
      const record = { ...incoming, ownerId: owner.id ?? rules.ownerId, custom: mergeCustom({}, row.custom) };
      companies.add({ kind: "prospect", ...record, domain: incoming.domain ?? null, id, at: NEW }, n);
      return { n, result: "added", notes, insert: { id, values: record } };
    }
    const found = { id: match.id, name: match.name, row: companies.row(match.id) };
    if (rules.policy === "skip") return { n, result: "skipped", notes: [], match: found };
    const changes = importChanges({ ...match, tags: match.tags as string[], custom: match.custom }, incoming, row.custom, rules.policy);
    if (!changes) return { n, result: "unchanged", notes, match: found };
    companies.change(match.id, changes);
    return { n, result: "updated", notes, match: found, update: { id: match.id, changes } };
  };
}

/** What the import says about a row once it is done. */
export const outcomeOf = ({ n, result, notes }: RowPlan<unknown>): ImportOutcome => ({
  n,
  result,
  message: result === "skipped" ? "Here already" : notes.length > 0 ? `${notes.join(". ")}.` : undefined,
});
