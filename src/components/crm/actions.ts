"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { contacts, organizations, savedViews, tasks } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { contactDeleteImpact, deleteContacts } from "@/lib/crm/contacts-delete";
import { CONTACT_LIST, readContactList } from "@/lib/crm/contacts-filters";
import { matchingContactIds } from "@/lib/crm/contacts-queries";
import type { DeleteImpact } from "@/lib/crm/contacts-words";
import { dismissPair } from "@/lib/crm/merge-pages";
import { mergeCompanies, mergeContacts } from "@/lib/crm/merge-run";
import { companyDeleteImpact, deleteCompanies } from "@/lib/crm/organizations-delete";
import { COMPANY_LIST, readCompanyList } from "@/lib/crm/organizations-filters";
import { matchingCompanyIds } from "@/lib/crm/organizations-queries";
import type { Score } from "@/lib/crm/score";
import { readScores, refreshScores } from "@/lib/crm/score-refresh";
import { subjectHref, type SubjectRef } from "@/lib/crm/subjects";
import { cleanListQuery, counted, MAX_SELECTION } from "@/lib/crm/views";
import { idArray, textArray } from "@/lib/crm/views-sql";
import { COMPANY_KINDS, isTerm, LIFECYCLE_STAGES, normaliseTags } from "@/lib/crm/vocabulary";
import { parseBusinessDateTime } from "@/lib/dates/business";
import { dateField, formErrors, formValues, requiredText, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { entityInWorkspace } from "@/lib/mcp/scope";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { isWorkspaceMember } from "@/lib/workspace/members";

// What the contacts and companies pages have in common: changing one thing on
// one or many records, deleting, and saved views.

export type Listed = "contacts" | "organizations";
type Result = { error?: string };

const TABLE = { contacts, organizations };
const LIST = { contacts: CONTACT_LIST, organizations: COMPANY_LIST };
const entitySchema = z.enum(["contacts", "organizations"]);
const idsSchema = z.array(z.uuid()).min(1).max(MAX_SELECTION);
const NOT_VALID = "That did not work. Reload the page and try again.";

async function viewer() {
  await requireUser();
  return requireCurrentWorkspace();
}

function refresh(entity: Listed) {
  revalidatePath(LIST[entity].path);
  revalidatePath(`${LIST[entity].path}/[id]`, "page");
}

/** Everything that matches a list's filters, for "select all". */
export async function selectAllMatching(entity: Listed, query: string): Promise<string[]> {
  const me = await viewer();
  const params = Object.fromEntries(new URLSearchParams(String(query)));
  return entitySchema.parse(entity) === "contacts"
    ? matchingContactIds(me, readContactList(params))
    : matchingCompanyIds(me, readCompanyList(params));
}

const changeSchema = z.object({
  entity: entitySchema,
  ids: idsSchema,
  /** "stage" is a contact's stage and a company's kind. */
  field: z.enum(["owner", "stage"]),
  value: z.string().nullable(),
  /** What the person saw when they changed one record. Refused if it is no longer that. */
  expected: z.string().nullable().optional(),
});

/** Sets the owner, or the stage or kind, of one or many records. */
export async function changeField(input: z.infer<typeof changeSchema>): Promise<Result & { changed?: number }> {
  const me = await viewer();
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return { error: NOT_VALID };
  const { entity, ids, field, value, expected } = parsed.data;
  const table = TABLE[entity];

  if (field === "owner") {
    if (value && !(isUuid(value) && (await isWorkspaceMember(me.id, value)))) {
      return { error: "That person is not in this team" };
    }
  } else if (!isTerm(entity === "contacts" ? LIFECYCLE_STAGES : COMPANY_KINDS, value)) {
    return { error: "Choose one from the list" };
  }

  const column = field === "owner" ? table.ownerId : entity === "contacts" ? contacts.lifecycleStage : organizations.kind;
  const values =
    field === "owner" ? { ownerId: value } : entity === "contacts" ? { lifecycleStage: value! } : { kind: value! };
  const changed = await db
    .update(table)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        eq(table.workspaceId, me.id),
        sql`${table.id} = any(${idArray(ids)})`,
        sql`${column}::text is distinct from ${value}`,
        expected === undefined ? undefined : sql`${column}::text is not distinct from ${expected}`,
      ),
    )
    .returning({ id: table.id });
  if (changed.length === 0 && expected !== undefined && expected !== value) {
    refresh(entity);
    return { error: "Someone else changed this first. This page now shows what they chose." };
  }
  refresh(entity);
  return { changed: changed.length };
}

const tagsSchema = z.object({
  entity: entitySchema,
  ids: idsSchema,
  add: z.array(z.string().max(200)).max(50),
  remove: z.array(z.string().max(200)).max(50),
});

/**
 * Adds and takes off tags without reading them first, so two people tagging
 * the same record both get their way.
 */
export async function changeTags(input: z.infer<typeof tagsSchema>): Promise<Result & { changed?: number }> {
  const me = await viewer();
  const parsed = tagsSchema.safeParse(input);
  if (!parsed.success) return { error: NOT_VALID };
  const { entity, ids } = parsed.data;
  const add = normaliseTags(parsed.data.add);
  const remove = normaliseTags(parsed.data.remove);
  const table = TABLE[entity];
  const next = sql`array(
    select t from unnest(${table.tags} || ${textArray(add)}) with ordinality as u (t, n)
    where t <> all(${textArray(remove)}) group by t order by min(n) limit 20)`;
  const changed = await db
    .update(table)
    .set({ tags: next, updatedAt: new Date() })
    .where(
      and(eq(table.workspaceId, me.id), sql`${table.id} = any(${idArray(ids)})`, sql`${table.tags} is distinct from ${next}`),
    )
    .returning({ id: table.id });
  refresh(entity);
  return { changed: changed.length };
}

/** What the delete dialog lists. */
export async function getDeleteImpact(entity: Listed, ids: string[]): Promise<DeleteImpact> {
  const me = await viewer();
  const checked = idsSchema.parse(ids);
  return entitySchema.parse(entity) === "contacts"
    ? contactDeleteImpact(me.id, checked)
    : companyDeleteImpact(me.id, checked);
}

/** Deletes one or many. Returns what to tell the person, or goes back to the list when `leave` is set. */
export async function deleteRecords(entity: Listed, ids: string[], leave = false): Promise<Result & { message?: string }> {
  const me = await viewer();
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success || !entitySchema.safeParse(entity).success) return { error: NOT_VALID };

  let message: string;
  if (entity === "contacts") {
    message = `${counted(await deleteContacts(me, parsed.data), "contact")} deleted`;
  } else {
    const { deleted, kept } = await deleteCompanies(me, parsed.data);
    if (deleted === 0 && kept.length > 0) {
      const names = kept.slice(0, 3).map((k) => `${k.name} has ${k.reason}`);
      return { error: `Nothing was deleted. ${names.join(". ")}.` };
    }
    message = `${counted(deleted, "company", "companies")} deleted${kept.length ? `, ${kept.length} kept` : ""}`;
  }
  refresh(entity);
  if (leave) redirect(LIST[entity].path);
  return { message };
}

const mergeSchema = z.object({
  keepId: z.uuid(),
  goneId: z.uuid(),
  choices: z.record(z.string().max(100), z.enum(["a", "b", "both"])),
  versions: z.object({ keep: z.iso.datetime(), gone: z.iso.datetime() }),
});

/** Merges two records and goes to the one that stays. */
export async function mergeRecords(entity: Listed, input: z.infer<typeof mergeSchema>): Promise<Result> {
  const me = await viewer();
  const parsed = mergeSchema.safeParse(input);
  if (!parsed.success || !entitySchema.safeParse(entity).success) return { error: NOT_VALID };
  const merge = entity === "contacts" ? mergeContacts : mergeCompanies;
  const result = await merge(me, parsed.data);
  if ("error" in result) return result;
  if (entity === "contacts") await refreshScores([result.merged]);
  refresh("contacts");
  refresh("organizations");
  redirect(`${LIST[entity].path}/${result.merged}`);
}

/** Takes a pair off the "Possible duplicates" page for good. */
export async function notDuplicates(entity: Listed, a: string, b: string): Promise<Result> {
  const me = await viewer();
  if (!isUuid(a) || !isUuid(b) || !entitySchema.safeParse(entity).success) return { error: NOT_VALID };
  await dismissPair(me, entity === "contacts" ? "contact" : "organization", a, b);
  revalidatePath(`${LIST[entity].path}/duplicates`);
  return {};
}

const taskSchema = z.object({ title: requiredText("Say what needs doing", 500), due: dateField });

/** A task about a record, for the person adding it. */
export async function addTask(subject: SubjectRef, _: FormState, formData: FormData): Promise<FormState> {
  const me = await viewer();
  const parsed = taskSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  if (!(await entityInWorkspace(subject.type, subject.id, me.id))) return { error: "That record no longer exists" };
  await db.insert(tasks).values({
    workspaceId: me.id,
    title: parsed.data.title,
    dueAt: parseBusinessDateTime(parsed.data.due),
    subjectType: subject.type,
    subjectId: subject.id,
    createdBy: me.userId,
    assignedTo: me.userId,
  });
  revalidatePath(subjectHref(subject));
  revalidatePath("/tasks");
  return null;
}

/** A contact's score worked out now, with the reasons. Saves it if it has moved. */
export async function explainScore(contactId: string): Promise<Score | null> {
  const me = await viewer();
  if (!isUuid(contactId)) return null;
  const [mine] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, me.id)));
  if (!mine) return null;
  await refreshScores([mine.id]);
  const result = (await readScores([mine.id])).get(mine.id);
  return result ? { score: result.score, parts: result.parts } : null;
}

const viewSchema = z.object({
  name: requiredText("Give the view a name", 60),
  shared: z.boolean(),
  query: z.string().max(4000),
});

/** Saves the list as it is filtered and sorted now. */
export async function createView(
  entity: Listed,
  input: z.infer<typeof viewSchema>,
): Promise<Result & { id?: string }> {
  const me = await viewer();
  const parsed = viewSchema.safeParse(input);
  if (!entitySchema.safeParse(entity).success) return { error: NOT_VALID };
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const [row] = await db
    .insert(savedViews)
    .values({
      workspaceId: me.id,
      userId: parsed.data.shared ? null : me.userId,
      entity,
      name: parsed.data.name,
      query: cleanListQuery(LIST[entity], parsed.data.query),
    })
    .returning({ id: savedViews.id });
  refresh(entity);
  return { id: row.id };
}

/** Your own views, and the shared ones, which belong to everyone. */
const mayChange = (me: { id: string; userId: string }, entity: Listed, id: string) =>
  and(
    eq(savedViews.id, id),
    eq(savedViews.workspaceId, me.id),
    eq(savedViews.entity, entity),
    or(isNull(savedViews.userId), eq(savedViews.userId, me.userId)),
  );

export async function updateView(
  entity: Listed,
  id: string,
  changes: Partial<z.infer<typeof viewSchema>>,
): Promise<Result> {
  const me = await viewer();
  const parsed = viewSchema.partial().safeParse(changes);
  if (!isUuid(id) || !entitySchema.safeParse(entity).success) return { error: NOT_VALID };
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, shared, query } = parsed.data;
  const values = {
    ...(name !== undefined && { name }),
    ...(shared !== undefined && { userId: shared ? null : me.userId }),
    ...(query !== undefined && { query: cleanListQuery(LIST[entity], query) }),
  };
  if (Object.keys(values).length === 0) return {};
  const changed = await db.update(savedViews).set(values).where(mayChange(me, entity, id)).returning({ id: savedViews.id });
  refresh(entity);
  return changed.length ? {} : { error: "That view has been deleted" };
}

export async function deleteView(entity: Listed, id: string): Promise<Result> {
  const me = await viewer();
  if (!isUuid(id) || !entitySchema.safeParse(entity).success) return { error: NOT_VALID };
  await db.delete(savedViews).where(mayChange(me, entity, id));
  refresh(entity);
  return {};
}
