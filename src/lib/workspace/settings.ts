import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";
import { formVersion } from "@/lib/forms";

// workspaces.settings. Every field has a default, so a workspace that has never
// opened its settings works, and a field added here needs no migration.
const settingsSchema = z.object({
  /** Who quotes and marketing email come from, by law as well as courtesy. */
  legalName: z.string().catch(""),
  companyNumber: z.string().catch(""),
  vatNumber: z.string().catch(""),
  registeredAddress: z.string().catch(""),
  website: z.string().catch(""),
  /** Added to new quotes. */
  quoteTerms: z.string().catch(""),
  quoteValidDays: z.number().int().min(1).max(365).catch(30),
  defaultTaxPercent: z.number().min(0).max(100).catch(20),
  /** Open deals with no activity for this many days count as going cold. */
  staleDealDays: z.number().int().min(1).max(365).catch(14),
  /** Renewals show up this many days before a contract ends. */
  renewalNoticeDays: z.number().int().min(1).max(365).catch(90),
  /**
   * Lets a connected AI assistant send email and quotes. Off to begin with: text
   * in an email somebody sent us could otherwise talk an assistant into it.
   */
  assistantMaySend: z.boolean().catch(false),
});

export type WorkspaceSettings = z.infer<typeof settingsSchema>;

export function parseWorkspaceSettings(stored: unknown): WorkspaceSettings {
  return settingsSchema.parse(stored && typeof stored === "object" ? stored : {});
}

/** The name and address that UK law wants on quotes and business email. */
export const hasCompanyDetails = (settings: Pick<WorkspaceSettings, "legalName" | "registeredAddress">) =>
  Boolean(settings.legalName.trim() && settings.registeredAddress.trim());

export const getWorkspaceSettings = cache(async (workspaceId: string): Promise<WorkspaceSettings> => {
  const [row] = await db
    .select({ settings: workspaces.settings })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return parseWorkspaceSettings(row?.settings);
});

/**
 * Changes some of the settings and leaves the rest. With `version`, the
 * `updatedAt` the form was loaded with, it saves nothing and returns false if
 * somebody else has changed them since.
 */
export async function saveWorkspaceSettings(
  workspaceId: string,
  changes: Partial<WorkspaceSettings>,
  { name, version }: { name?: string; version?: string } = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ settings: workspaces.settings, updatedAt: workspaces.updatedAt })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("update");
    if (!row || (version && formVersion(row.updatedAt) !== version)) return false;
    await tx
      .update(workspaces)
      .set({ name, settings: { ...parseWorkspaceSettings(row.settings), ...changes }, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));
    return true;
  });
}
