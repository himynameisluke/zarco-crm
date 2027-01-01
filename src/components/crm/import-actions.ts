"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import type { ImportOutcome, ImportRow } from "@/lib/crm/import";
import { findExisting, importChunk, type ImportSettings } from "@/lib/crm/import-run";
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

/** Which of these rows are in the CRM already, by row number. */
export async function checkImportRows(entity: Listed, rows: ImportRow[]): Promise<number[]> {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  return findExisting(workspace, entitySchema.parse(entity), rowsSchema.parse(rows));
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
