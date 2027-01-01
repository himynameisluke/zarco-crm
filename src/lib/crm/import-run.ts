import "server-only";
import { createHash } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { contacts, organizations } from "@/lib/db/schema";
import { attachContacts } from "@/lib/email/threads";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import type { Tx } from "./contacts-delete";
import { getCustomFields } from "./custom-fields";
import { readCompanyRow, readContactRow, type ImportEntity, type ImportOutcome, type ImportRow } from "./import";
import {
  companyLookup,
  companyPlanner,
  contactLookup,
  contactPlanner,
  outcomeOf,
  type ImportLookup,
  type ImportSettings,
  type KnownRecords,
  type RowPlan,
} from "./import-plan";
import { personKey } from "./merge-similar";
import { companyKey, ownDomain } from "./organizations-names";
import { refreshScores } from "./score-refresh";
import { counted, type Viewer } from "./views";
import { idArray, textArray } from "./views-sql";
import { normaliseTags } from "./vocabulary";

// Importing a spreadsheet, one chunk of rows per request. What happens to each
// row is decided in import-plan.ts. A chunk is one transaction, and its new
// records have ids worked out from the import and the row number. So a chunk
// that was saved but whose answer got lost can be sent again: it finds its own
// records and adds nothing twice.

/** Makes a record's id, the same each time the same row of the same import is sent. */
const idMaker = (viewer: Viewer, batchId: string) => (kind: string) => {
  const hex = createHash("sha256").update(`${viewer.id}:${batchId}:${kind}`).digest("hex");
  // Shaped as a version 8 UUID, the version meant for ids made like this.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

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
  const rules = { ...settings, tags: normaliseTags(settings.tags) };
  const newId = idMaker(viewer, settings.batchId);
  const plans = await db.transaction(async (tx) => {
    // One chunk at a time in a workspace. Two at once could each add the same company.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`import:${viewer.id}`}, 0))`);
    if (entity === "contacts") {
      const read = rows.map((row) => ({ n: row.n, ...readContactRow(row, fields) }));
      const known = await loadKnown(tx, viewer, entity, contactLookup(read), read.map((r) => newId(`contact:${r.n}`)));
      const planned = read.map(contactPlanner(known, rules, members, newId));
      await save(tx, viewer, entity, settings, planned, known.contacts);
      return planned;
    }
    const read = rows.map((row) => ({ n: row.n, ...readCompanyRow(row, fields) }));
    const known = await loadKnown(tx, viewer, entity, companyLookup(read), read.map((r) => newId(`organization:${r.n}`)));
    const planned = read.map(companyPlanner(known, rules, members, newId));
    await save(tx, viewer, entity, settings, planned, known.companies);
    return planned;
  });
  if (entity === "contacts") {
    const saved = [...new Set(plans.flatMap((p) => p.insert?.id ?? p.update?.id ?? (p.result === "added" ? (p.match?.id ?? []) : [])))];
    const sameAddress = new Set(plans.flatMap((p) => (p.update && !("email" in p.update.changes) ? p.update.id : [])));
    await attachContacts(viewer.id, saved.filter((id) => !sameAddress.has(id)));
    await refreshScores(saved);
  }
  return plans.map(outcomeOf);
}

/** Microseconds, which a Date would round. */
const age = (column: typeof contacts.createdAt | typeof organizations.createdAt) =>
  sql<number>`(extract(epoch from ${column}) * 1000000)::float8`;

/** The records that some rows could be, and the companies they could go under. */
export async function loadKnown(
  tx: Tx | typeof db,
  viewer: Viewer,
  entity: ImportEntity,
  wanted: ImportLookup,
  ids: string[] = [],
): Promise<KnownRecords> {
  const names = new Set(wanted.companies);
  const domains = new Set(wanted.domains);
  const everyCompany = await tx
    .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, at: age(organizations.createdAt) })
    .from(organizations)
    .where(eq(organizations.workspaceId, viewer.id));
  const ours = new Set(ids);
  const companies = everyCompany.filter((c) => {
    const domain = ownDomain(c.domain);
    return names.has(companyKey(c.name)) || (domain && domains.has(domain)) || ours.has(c.id);
  });
  if (entity === "organizations") {
    const full = await tx
      .select({ row: organizations, at: age(organizations.createdAt) })
      .from(organizations)
      .where(and(eq(organizations.workspaceId, viewer.id), sql`${organizations.id} = any(${idArray(companies.map((c) => c.id))})`));
    return { companies: full.map(({ row, at }) => ({ ...row, at })), contacts: [] };
  }

  // Names are compared without case, accents or punctuation, so that happens here.
  const people = new Set(wanted.people);
  const namesakes = people.size
    ? await tx
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
        .from(contacts)
        .where(eq(contacts.workspaceId, viewer.id))
    : [];
  const byId = [...ids, ...namesakes.filter((c) => people.has(personKey(c))).map((c) => c.id)];
  const full = await tx
    .select({ row: contacts, at: age(contacts.createdAt) })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, viewer.id),
        or(sql`lower(${contacts.email}) = any(${textArray(wanted.emails)})`, sql`${contacts.id} = any(${idArray(byId)})`),
      ),
    );
  return { companies, contacts: full.map(({ row, at }) => ({ ...row, at })) };
}

/** Writes what was planned, and logs it. */
async function save(
  tx: Tx,
  viewer: Viewer,
  entity: ImportEntity,
  settings: ImportSettings,
  plans: RowPlan<object>[],
  known: Array<{ id: string; at: number }>,
) {
  const newCompanies = plans.flatMap((p) => p.newCompany ?? []);
  if (newCompanies.length > 0) {
    await tx.insert(organizations).values(newCompanies.map((c) => ({ ...c, workspaceId: viewer.id }))).onConflictDoNothing();
  }
  const added = plans.flatMap((p) => (p.insert ? [{ ...p.insert.values, id: p.insert.id, workspaceId: viewer.id }] : []));
  const changes = plans.flatMap((p) => p.update ?? []);
  const table = entity === "contacts" ? contacts : organizations;
  if (added.length > 0) await tx.insert(table).values(added as (typeof table.$inferInsert)[]);
  for (const change of changes) {
    await tx
      .update(table)
      .set({ ...change.changes, updatedAt: new Date() })
      .where(and(eq(table.id, change.id), eq(table.workspaceId, viewer.id)));
  }

  // An import can overwrite a great deal at once, so the log keeps every record as it was before.
  const changedIds = new Set(changes.map((c) => c.id));
  const before = known.filter((record) => changedIds.has(record.id)).map(({ at: _at, ...record }) => record);
  if (added.length + before.length === 0) return;
  const type = entity === "contacts" ? "contact" : "organization";
  const noun = (n: number) => (type === "contact" ? counted(n, "contact") : counted(n, "company", "companies"));
  await audit(
    {
      workspaceId: viewer.id,
      actorId: viewer.userId,
      via: "web",
      action: `${type}.imported`,
      entityType: type,
      summary: `Imported ${noun(added.length)} and changed ${before.length.toLocaleString("en-GB")}`,
      before: { batchId: settings.batchId, policy: settings.policy, changed: before },
    },
    tx,
  );
}
