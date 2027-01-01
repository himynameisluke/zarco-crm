import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";
import { getWorkspaceMembers, type WorkspaceMember } from "@/lib/workspace/members";

import type { Tx } from "./contacts-delete";
import { getCustomFields } from "./custom-fields";
import { mergeCustom, type CustomField } from "./custom-fields-values";
import {
  importChanges,
  readCompanyRow,
  readContactRow,
  type ImportEntity,
  type ImportOutcome,
  type ImportPolicy,
  type ImportRow,
  type ReadContact,
} from "./import";
import { personKey } from "./merge-similar";
import { companyKey, toDomain, workDomain } from "./organizations-names";
import { refreshScores } from "./score-refresh";
import { counted, type Viewer } from "./views";
import { textArray } from "./views-sql";
import { normaliseTags } from "./vocabulary";

// Importing a spreadsheet, one chunk of rows per request. A chunk is one
// transaction, and its new records have ids worked out from the import and the
// row number. So a chunk that was saved but whose answer got lost can be sent
// again: it finds its own records and adds nothing twice.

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

type Chunk = { viewer: Viewer; settings: ImportSettings; rows: ImportRow[]; members: WorkspaceMember[]; fields: CustomField[] };
type KnownCompany = { id: string; name: string; domain: string | null; createdAt: Date };

/** A record's id, the same each time the same row of the same import is sent. */
function rowId(viewer: Viewer, batchId: string, kind: string): string {
  const hex = createHash("sha256").update(`${viewer.id}:${batchId}:${kind}`).digest("hex");
  // Shaped as a version 8 UUID, the version meant for ids made like this.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function importChunk(
  viewer: Viewer,
  entity: ImportEntity,
  rows: ImportRow[],
  settings: ImportSettings,
): Promise<ImportOutcome[]> {
  const [members, fields] = await Promise.all([
    getWorkspaceMembers(viewer.id),
    getCustomFields(viewer.id, entity === "contacts" ? "contact" : "organization"),
  ]);
  const chunk: Chunk = { viewer, settings: { ...settings, tags: normaliseTags(settings.tags) }, rows, members, fields };
  const { outcomes, touched } = await db.transaction(async (tx) => {
    // One chunk at a time in a workspace. Two at once could each add the same company.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`import:${viewer.id}`}, 0))`);
    return entity === "contacts" ? importContacts(tx, chunk) : importCompanies(tx, chunk);
  });
  if (entity === "contacts") await refreshScores(touched);
  return outcomes;
}

/** The owner a row names, by address or by name. */
function findOwner(members: WorkspaceMember[], text: string | null): { id?: string; warning?: string } {
  if (!text) return {};
  const wanted = text.trim().toLowerCase();
  const member = members.find((m) => m.email?.toLowerCase() === wanted || m.name.toLowerCase() === wanted);
  return member ? { id: member.id } : { warning: `Owner left out: nobody here is called “${text.slice(0, 40)}”` };
}

const loadCompanies = (tx: Tx, workspaceId: string): Promise<KnownCompany[]> =>
  tx
    .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, createdAt: organizations.createdAt })
    .from(organizations)
    .where(eq(organizations.workspaceId, workspaceId))
    .orderBy(asc(organizations.createdAt), asc(organizations.id));

/** Finds companies by domain and then by name. Where two match, the older one. */
function companyIndex(companies: KnownCompany[]) {
  const byDomain = new Map<string, string>();
  const byName = new Map<string, string>();
  const add = ({ id, name, domain }: Omit<KnownCompany, "createdAt">) => {
    const key = domain?.toLowerCase();
    if (key && !byDomain.has(key)) byDomain.set(key, id);
    if (!byName.has(companyKey(name))) byName.set(companyKey(name), id);
  };
  companies.forEach(add);
  return {
    add,
    domain: (domain: string | null) => (domain ? byDomain.get(domain) : undefined),
    name: (name: string) => byName.get(companyKey(name)),
  };
}

const message = (warnings: string[]) => (warnings.length ? `${warnings.join(". ")}.` : undefined);

type ChunkResult = { outcomes: ImportOutcome[]; touched: string[] };

async function importContacts(tx: Tx, { viewer, settings, rows, members, fields }: Chunk): Promise<ChunkResult> {
  const read = rows.map((row) => ({ n: row.n, id: rowId(viewer, settings.batchId, `contact:${row.n}`), ...readContactRow(row, fields) }));
  const companies = companyIndex(await loadCompanies(tx, viewer.id));

  // Everyone these rows could be, oldest first so that a match is always the same one.
  const emails = read.flatMap((r) => r.values?.email ?? []);
  const names = read.filter((r) => r.values && !r.values.email).map((r) => personKey(toNames(r.values!)));
  const existing = await tx
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, viewer.id),
        sql`(lower(${contacts.email}) = any(${textArray(emails)})
          or ${contacts.id}::text = any(${textArray(read.map((r) => r.id))})
          ${names.length ? sql`or ${contacts.firstName} is not null or ${contacts.lastName} is not null` : sql``})`,
      ),
    )
    .orderBy(asc(contacts.createdAt), asc(contacts.id));
  const byId = new Map(existing.map((c) => [c.id, c]));
  const byEmail = new Map<string, string>();
  const byName = new Map<string, string>();
  const nameKey = (person: { firstName: string | null; lastName: string | null }, companyId: string | null) =>
    `${personKey(person)}|${companyId ?? ""}`;
  const remember = (c: (typeof existing)[number]) => {
    byId.set(c.id, c);
    const email = c.email?.toLowerCase();
    if (email && !byEmail.has(email)) byEmail.set(email, c.id);
    if (!byName.has(nameKey(c, c.organizationId))) byName.set(nameKey(c, c.organizationId), c.id);
  };
  existing.forEach(remember);

  const outcomes: ImportOutcome[] = [];
  const touched: string[] = [];
  const before: unknown[] = [];
  let added = 0;
  for (const row of read) {
    if (!row.values) {
      outcomes.push({ n: row.n, result: "failed", message: `${row.errors.join(". ")}.` });
      continue;
    }
    if (byId.has(row.id)) {
      outcomes.push({ n: row.n, result: "added", message: message(row.warnings) });
      touched.push(row.id);
      continue;
    }
    const owner = findOwner(members, row.owner);
    const company = await companyFor(tx, viewer, settings, companies, row, owner.id);
    const warnings = [...row.warnings, ...[owner.warning, company.warning].filter((w) => w !== undefined)];
    const incoming = {
      ...row.values,
      ...(company.id && { organizationId: company.id }),
      ...(owner.id && { ownerId: owner.id }),
      tags: normaliseTags([...(row.values.tags ?? []), ...settings.tags]),
    };
    const matchId = row.values.email
      ? byEmail.get(row.values.email)
      : byName.get(nameKey(toNames(row.values), company.id ?? null));
    const match = matchId ? byId.get(matchId) : undefined;

    if (!match) {
      const [record] = await tx
        .insert(contacts)
        .values({
          ...incoming,
          id: row.id,
          workspaceId: viewer.id,
          ownerId: owner.id ?? settings.ownerId,
          custom: mergeCustom({}, row.custom),
        })
        .returning();
      remember(record);
      touched.push(record.id);
      added++;
      outcomes.push({ n: row.n, result: "added", message: message(warnings) });
      continue;
    }
    if (settings.policy === "skip") {
      outcomes.push({ n: row.n, result: "skipped", message: "Here already" });
      continue;
    }
    const changes = importChanges(match, incoming, row.custom, settings.policy);
    if (!changes) {
      outcomes.push({ n: row.n, result: "unchanged", message: message(warnings) });
      continue;
    }
    const [record] = await tx
      .update(contacts)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(contacts.id, match.id))
      .returning();
    before.push(match);
    byId.set(record.id, record);
    touched.push(record.id);
    outcomes.push({ n: row.n, result: "updated", message: message(warnings) });
  }
  await logChunk(tx, viewer, "contact", settings, added, before);
  return { outcomes, touched };
}

const toNames = (values: { firstName?: string | null; lastName?: string | null }) => ({
  firstName: values.firstName ?? null,
  lastName: values.lastName ?? null,
});

/** The company a contact's row names, made if need be. With no name, the one that owns their email domain. */
async function companyFor(
  tx: Tx,
  viewer: Viewer,
  settings: ImportSettings,
  companies: ReturnType<typeof companyIndex>,
  row: ReadContact,
  ownerId: string | undefined,
): Promise<{ id?: string; warning?: string }> {
  const given = toDomain(row.companyDomain);
  const byEmail = workDomain(row.values?.email);
  if (!row.company) return { id: companies.domain(given) ?? companies.domain(byEmail) };
  const found = companies.domain(given) ?? companies.name(row.company);
  if (found) return { id: found };
  if (!settings.createCompanies) return { warning: `Company left out: “${row.company.slice(0, 40)}” is not here` };
  // A domain belongs to one company. If another has it, this one goes without.
  const domain = given ?? byEmail;
  const company = {
    id: rowId(viewer, settings.batchId, `company:${companyKey(row.company)}`),
    name: row.company,
    domain: companies.domain(domain) ? null : domain,
  };
  await tx
    .insert(organizations)
    .values({ ...company, workspaceId: viewer.id, ownerId: ownerId ?? settings.ownerId, tags: settings.tags })
    .onConflictDoNothing();
  companies.add(company);
  return { id: company.id };
}

async function importCompanies(tx: Tx, { viewer, settings, rows, members, fields }: Chunk): Promise<ChunkResult> {
  const companies = companyIndex(await loadCompanies(tx, viewer.id));
  const outcomes: ImportOutcome[] = [];
  const before: unknown[] = [];
  let added = 0;
  const load = async (id: string) =>
    (await tx.select().from(organizations).where(and(eq(organizations.id, id), eq(organizations.workspaceId, viewer.id))))[0];

  for (const raw of rows) {
    const row = readCompanyRow(raw, fields);
    const id = rowId(viewer, settings.batchId, `organization:${raw.n}`);
    if (!row.values) {
      outcomes.push({ n: raw.n, result: "failed", message: `${row.errors.join(". ")}.` });
      continue;
    }
    const owner = findOwner(members, row.owner);
    const warnings = [...row.warnings, ...(owner.warning ? [owner.warning] : [])];
    const incoming = {
      ...row.values,
      ...(owner.id && { ownerId: owner.id }),
      tags: normaliseTags([...(row.values.tags ?? []), ...settings.tags]),
    };
    const matchId = companies.domain(row.values.domain ?? null) ?? companies.name(row.values.name);
    const match = matchId ? await load(matchId) : undefined;

    if (match?.id === id) {
      outcomes.push({ n: raw.n, result: "added", message: message(warnings) });
    } else if (!match) {
      await tx.insert(organizations).values({
        ...incoming,
        id,
        workspaceId: viewer.id,
        ownerId: owner.id ?? settings.ownerId,
        custom: mergeCustom({}, row.custom),
      });
      companies.add({ id, name: row.values.name, domain: row.values.domain ?? null });
      added++;
      outcomes.push({ n: raw.n, result: "added", message: message(warnings) });
    } else if (settings.policy === "skip") {
      outcomes.push({ n: raw.n, result: "skipped", message: "Here already" });
    } else {
      const changes = importChanges(match, incoming, row.custom, settings.policy);
      if (changes) {
        await tx.update(organizations).set({ ...changes, updatedAt: new Date() }).where(eq(organizations.id, match.id));
        before.push(match);
      }
      outcomes.push({ n: raw.n, result: changes ? "updated" : "unchanged", message: message(warnings) });
    }
  }
  await logChunk(tx, viewer, "organization", settings, added, before);
  return { outcomes, touched: [] };
}

/** An import can overwrite a great deal at once, so the log keeps every record as it was before. */
async function logChunk(
  tx: Tx,
  viewer: Viewer,
  type: "contact" | "organization",
  settings: ImportSettings,
  added: number,
  before: unknown[],
) {
  if (added + before.length === 0) return;
  const noun = (n: number) => (type === "contact" ? counted(n, "contact") : counted(n, "company", "companies"));
  await audit(
    {
      workspaceId: viewer.id,
      actorId: viewer.userId,
      via: "web",
      action: `${type}.imported`,
      entityType: type,
      summary: `Imported ${noun(added)} and changed ${before.length.toLocaleString("en-GB")}`,
      before: { batchId: settings.batchId, policy: settings.policy, changed: before },
    },
    tx,
  );
}

/** Which rows are in the CRM already, for the preview. */
export async function findExisting(viewer: Viewer, entity: ImportEntity, rows: ImportRow[]): Promise<number[]> {
  if (entity === "organizations") {
    const companies = companyIndex(await db.transaction((tx) => loadCompanies(tx, viewer.id)));
    return rows
      .filter(({ cells }) => companies.domain(toDomain(cells.domain ?? cells.website)) ?? (cells.name && companies.name(cells.name)))
      .map((r) => r.n);
  }
  const emails = rows.flatMap((r) => r.cells.email?.toLowerCase() ?? []);
  const found = await db
    .select({ email: sql<string>`lower(${contacts.email})` })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, viewer.id), sql`lower(${contacts.email}) = any(${textArray(emails)})`));
  const known = new Set(found.map((f) => f.email));
  return rows.filter((r) => r.cells.email && known.has(r.cells.email.toLowerCase())).map((r) => r.n);
}
