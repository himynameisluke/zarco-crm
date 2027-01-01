"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { ImportOutcome, ImportRow } from "@/lib/crm/import";
import type { ImportLookup, ImportSettings, KnownRecords } from "@/lib/crm/import-plan";
import { importChunk, loadKnown } from "@/lib/crm/import-run";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { isWorkspaceMember } from "@/lib/workspace/members";

import type { Listed } from "./actions";

const entitySchema = z.enum(["contacts", "organizations"]);
const rowsSchema = z
  .array(z.object({ n: z.int().min(1), cells: z.record(z.string().max(100), z.string().max(20_001)) }))
  .max(2000);
const settingsSchema = z.object({
  batchId: z.uuid(),
  policy: z.enum(["fill", "overwrite", "skip"]),
  ownerId: z.uuid().nullable(),
  tags: z.array(z.string().max(100)).max(20),
  createCompanies: z.boolean(),
});

const keys = z.array(z.string().max(400)).max(5000);
const lookupSchema = z.object({ emails: keys, people: keys, companies: keys, domains: keys });

/** What telling records apart needs, whatever the file has in it. */
const ALWAYS = ["id", "at", "name", "domain", "firstName", "lastName", "email", "organizationId", "ownerId", "tags", "custom"];

/** The records some rows could be, for the preview, with only the fields that the file has. */
export async function lookUpForImport(entity: Listed, lookup: ImportLookup, fields: string[]): Promise<KnownRecords> {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const wanted = new Set([...ALWAYS, ...z.array(z.string().max(100)).max(200).parse(fields)]);
  const known = await loadKnown(db, workspace, entitySchema.parse(entity), lookupSchema.parse(lookup));
  const trim = <T extends object>(record: T) => Object.fromEntries(Object.entries(record).filter(([key]) => wanted.has(key))) as T;
  return { companies: known.companies.map(trim), contacts: known.contacts.map(trim) };
}

/** Imports one chunk. Sending the same chunk of the same import twice adds nothing twice. */
export async function importRows(
  entity: Listed,
  rows: ImportRow[],
  settings: ImportSettings,
): Promise<{ outcomes: ImportOutcome[] } | { error: string }> {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const parsed = z.tuple([entitySchema, rowsSchema, settingsSchema]).safeParse([entity, rows, settings]);
  if (!parsed.success) return { error: "These rows could not be read. Start again from the file." };
  const [kind, chunk, chosen] = parsed.data;
  if (chosen.ownerId && !(await isWorkspaceMember(workspace.id, chosen.ownerId))) {
    return { error: "The owner you chose is no longer in this team" };
  }
  const outcomes = await importChunk(workspace, kind, chunk, chosen);
  revalidatePath("/contacts");
  revalidatePath("/organizations");
  return { outcomes };
}
