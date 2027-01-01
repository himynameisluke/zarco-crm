import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { auditLog, contacts, organizations } from "@/lib/db/schema";
import { formatDateShort, formatMoney } from "@/lib/format";
import { formVersion } from "@/lib/forms";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { getCustomFields } from "./custom-fields";
import { customText, customValues } from "./custom-fields-values";
import {
  COMPANY_MERGE_FIELDS,
  CONTACT_MERGE_FIELDS,
  defaultChoice,
  differingCustom,
  differs,
  type Choice,
  type MergeField,
} from "./merge";
import { pairKey, similarCompanies, similarContacts, type Pair } from "./merge-similar";
import { contactName } from "./names";
import type { Viewer } from "./views";
import { COMPANY_KINDS, LEAD_SOURCES, LIFECYCLE_STAGES, term } from "./vocabulary";

// What the "Possible duplicates" and "Merge" pages show.

export type MergeKind = "contact" | "organization";

export type MergeSide = { id: string; name: string; detail: string; added: string; version: string };
export type MergeQuestion = { key: string; label: string; a: string; b: string; start: Choice; canKeepBoth: boolean };
export type MergeComparison = {
  keep: MergeSide;
  other: MergeSide;
  /** Where the two differ and somebody has to choose. */
  questions: MergeQuestion[];
  /** What the one that stays gains from the other, without asking. */
  gains: string[];
};

/** Puts two records side by side. Null if either is missing. */
export async function compareRecords(
  workspaceId: string,
  kind: MergeKind,
  keepId: string,
  otherId: string,
): Promise<MergeComparison | null> {
  const [members, fields] = await Promise.all([getWorkspaceMembers(workspaceId), getCustomFields(workspaceId, kind)]);
  const owner = (id: unknown) => members.find((m) => m.id === id)?.name ?? "Someone who has left";

  if (kind === "contact") {
    const rows = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, [keepId, otherId])));
    const [a, b] = [rows.find((r) => r.id === keepId), rows.find((r) => r.id === otherId)];
    if (!a || !b) return null;
    const companies = await namesOf(workspaceId, [a.organizationId, b.organizationId]);
    const show = (key: string, row: typeof a) =>
      ({
        name: [row.firstName, row.lastName].filter(Boolean).join(" "),
        company: companies.get(row.organizationId ?? "") ?? "",
        stage: term(LIFECYCLE_STAGES, row.lifecycleStage).label,
        owner: row.ownerId ? owner(row.ownerId) : "",
        source: row.leadSource ? term(LEAD_SOURCES, row.leadSource).label : "",
        linkedin: row.linkedinUrl,
      })[key] ?? plain(CONTACT_MERGE_FIELDS, key, row);
    const side = (row: typeof a): MergeSide => ({
      id: row.id,
      name: contactName(row),
      detail: [row.title, companies.get(row.organizationId ?? ""), row.email].filter(Boolean).join(" · "),
      added: formatDateShort(row.createdAt),
      version: formVersion(row.updatedAt),
    });
    return { keep: side(a), other: side(b), ...compare(CONTACT_MERGE_FIELDS, a, b, show, fields) };
  }

  const rows = await db
    .select()
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), inArray(organizations.id, [keepId, otherId])));
  const [a, b] = [rows.find((r) => r.id === keepId), rows.find((r) => r.id === otherId)];
  if (!a || !b) return null;
  const parents = await namesOf(workspaceId, [a.parentId, b.parentId]);
  const show = (key: string, row: typeof a) =>
    ({
      kind: term(COMPANY_KINDS, row.kind).label,
      owner: row.ownerId ? owner(row.ownerId) : "",
      source: row.leadSource ? term(LEAD_SOURCES, row.leadSource).label : "",
      parent: parents.get(row.parentId ?? "") ?? "",
      address: [row.addressLine, row.city, row.postcode, row.country].filter(Boolean).join(", "),
      revenue: row.annualRevenuePence === null ? "" : formatMoney(row.annualRevenuePence),
    })[key] ?? plain(COMPANY_MERGE_FIELDS, key, row);
  const side = (row: typeof a): MergeSide => ({
    id: row.id,
    name: row.name,
    detail: [row.domain, row.city].filter(Boolean).join(" · "),
    added: formatDateShort(row.createdAt),
    version: formVersion(row.updatedAt),
  });
  return { keep: side(a), other: side(b), ...compare(COMPANY_MERGE_FIELDS, a, b, show, fields) };
}

function plain<Row>(fields: readonly MergeField<Row>[], key: string, row: Row): string {
  const value = row[fields.find((f) => f.key === key)!.columns[0]];
  return value === null || value === undefined ? "" : String(value);
}

function compare<Row extends { custom: unknown; tags: string[] }>(
  fields: readonly MergeField<Row>[],
  a: Row,
  b: Row,
  show: (key: string, row: Row) => string,
  customFields: Awaited<ReturnType<typeof getCustomFields>>,
): Pick<MergeComparison, "questions" | "gains"> {
  const asked = fields.filter((f) => differs(f, a, b));
  const clashing = differingCustom(customFields, a.custom, b.custom);
  const [mine, theirs] = [customValues(a.custom), customValues(b.custom)];
  const newTags = b.tags.filter((t) => !a.tags.includes(t));
  return {
    questions: [
      ...asked.map((f) => ({
        key: f.key,
        label: f.label,
        a: show(f.key, a),
        b: show(f.key, b),
        start: defaultChoice(f, a, b),
        canKeepBoth: f.canKeepBoth ?? false,
      })),
      ...clashing.map((f) => ({
        key: `custom.${f.key}`,
        label: f.label,
        a: customText(f, mine[f.key]) ?? "",
        b: customText(f, theirs[f.key]) ?? "",
        start: "a" as const,
        canKeepBoth: false,
      })),
    ],
    gains: [
      ...fields.filter((f) => !asked.includes(f) && defaultChoice(f, a, b) === "b").map((f) => `${f.label}: ${show(f.key, b)}`),
      ...customFields
        .filter((f) => customText(f, mine[f.key]) === null && customText(f, theirs[f.key]) !== null)
        .map((f) => `${f.label}: ${customText(f, theirs[f.key])}`),
      ...(newTags.length ? [`Tags: ${newTags.join(", ")}`] : []),
    ],
  };
}

async function namesOf(workspaceId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = ids.filter((id): id is string => id !== null);
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), inArray(organizations.id, wanted)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export type DuplicatePair = { reason: string; a: MergeSide; b: MergeSide };
const SHOWN = 50;

/** Pairs that look like one record, surest first, without the ones somebody has said are different. */
export async function possibleDuplicates(
  workspaceId: string,
  kind: MergeKind,
): Promise<{ pairs: DuplicatePair[]; total: number }> {
  const dismissed = await dismissedPairs(workspaceId, kind);
  const keepOpen = (pairs: Pair[]) => pairs.filter((p) => !dismissed.has(pairKey(p.a, p.b)));
  const shape = <Row extends { id: string; createdAt: Date; updatedAt: Date }>(
    pairs: Pair[],
    rows: Row[],
    words: (row: Row) => Pick<MergeSide, "name" | "detail">,
  ) => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const side = (row: Row) => ({
      id: row.id,
      added: formatDateShort(row.createdAt),
      version: formVersion(row.updatedAt),
      ...words(row),
    });
    return {
      total: pairs.length,
      pairs: pairs.slice(0, SHOWN).map((p) => ({ reason: p.reason, a: side(byId.get(p.a)!), b: side(byId.get(p.b)!) })),
    };
  };

  // Oldest first, so that the record offered to keep is the one that was there before.
  if (kind === "contact") {
    const rows = await db
      .select({
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        phone: contacts.phone,
        organizationId: contacts.organizationId,
        company: organizations.name,
        createdAt: contacts.createdAt,
        updatedAt: contacts.updatedAt,
      })
      .from(contacts)
      .leftJoin(organizations, eq(organizations.id, contacts.organizationId))
      .where(eq(contacts.workspaceId, workspaceId))
      .orderBy(contacts.createdAt, contacts.id);
    return shape(keepOpen(similarContacts(rows)), rows, (r) => ({
      name: contactName(r),
      detail: [r.company, r.email, r.phone].filter(Boolean).join(" · "),
    }));
  }
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      domain: organizations.domain,
      city: organizations.city,
      createdAt: organizations.createdAt,
      updatedAt: organizations.updatedAt,
    })
    .from(organizations)
    .where(eq(organizations.workspaceId, workspaceId))
    .orderBy(organizations.createdAt, organizations.id);
  return shape(keepOpen(similarCompanies(rows)), rows, (r) => ({
    name: r.name,
    detail: [r.domain, r.city].filter(Boolean).join(" · "),
  }));
}

// "These are two people" is a decision worth a record of who made it, so it is
// kept in the audit log and read back from there.

async function dismissedPairs(workspaceId: string, kind: MergeKind): Promise<Set<string>> {
  const rows = await db
    .select({ a: auditLog.entityId, b: sql<string | null>`${auditLog.before}->>'other'` })
    .from(auditLog)
    .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.action, `${kind}.not_duplicate`)));
  return new Set(rows.flatMap((r) => (r.a && r.b ? [pairKey(r.a, r.b)] : [])));
}

export async function dismissPair(viewer: Viewer, kind: MergeKind, a: string, b: string): Promise<boolean> {
  const names =
    kind === "contact"
      ? (await db.select().from(contacts).where(and(eq(contacts.workspaceId, viewer.id), inArray(contacts.id, [a, b])))).map(contactName)
      : [...(await namesOf(viewer.id, [a, b])).values()];
  if (names.length !== 2) return false;
  await audit({
    workspaceId: viewer.id,
    actorId: viewer.userId,
    via: "web",
    action: `${kind}.not_duplicate`,
    entityType: kind,
    entityId: a,
    summary: `Said that ${names[0]} and ${names[1]} are not the same ${kind === "contact" ? "person" : "company"}`,
    before: { other: b },
  });
  return true;
}
