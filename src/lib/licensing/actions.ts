"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { integrations, invoices, licenceAccounts } from "@/lib/db/schema";
import { formErrors, formValues, requiredText, textField, type FormState } from "@/lib/forms";
import { getIntegration, getIntegrationSecret, saveIntegration } from "@/lib/integrations/store";
import { runJobNow } from "@/lib/jobs/runner";
import { requireCurrentWorkspace, requireRealWorkspaceAdmin, requireWorkspaceAdmin } from "@/lib/workspace/current";

import { updateSyncState } from "./connection";
import { LICENSING_JOB } from "./job";
import { readOverview } from "./overview";
import { fetchOverview, PortalError, portalOrigin } from "./portal";

// The connection to the licensing portal: Settings, Connections.

const connectionSchema = z.object({
  url: requiredText("Enter the portal's address", 300),
  key: textField(500),
});

function revalidate() {
  for (const path of ["/licences", "/invoices", "/renewals", "/settings/integrations"]) revalidatePath(path, "layout");
}

/** Tests the address and key by reading from the portal, saves them if that works, then copies everything. */
export async function saveLicensingConnection(_: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireRealWorkspaceAdmin();
  if (!hasEncryptionKey()) return { error: "The server has no encryption key yet, so the key cannot be stored safely." };
  const parsed = connectionSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);

  let url: string;
  const saved = await getIntegration(workspace.id, "licensing");
  try {
    url = portalOrigin(parsed.data.url);
    // A saved key only ever goes to the address it was entered for.
    const key = parsed.data.key ?? (saved?.config.url === url ? await getIntegrationSecret(workspace.id, "licensing") : null);
    if (!key) {
      const why = saved?.hasSecret ? "Enter the key again, because the address is different." : "Enter the key";
      return { error: why, fieldErrors: { key: why } };
    }
    readOverview(await fetchOverview({ url, key }));
  } catch (error) {
    if (!(error instanceof PortalError)) throw error;
    const field = error.problem === "key" ? "key" : "url";
    return { error: `Nothing was saved. ${error.message}`, fieldErrors: { [field]: error.message } };
  }

  await saveIntegration({
    workspaceId: workspace.id,
    provider: "licensing",
    config: { url },
    secret: parsed.data.key ?? undefined,
    userId: workspace.userId,
  });
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "integration.saved",
    entityType: "integration",
    summary: `Connected the licensing portal at ${url}`,
  });
  if (saved?.config.url !== url) {
    // Another portal: start afresh, so that its history is not announced as news.
    await updateSyncState(workspace.id, () => ({ lastRunAt: null, conditions: {}, failingSince: null, problems: [] }));
  }
  const first = await runSync(workspace.id);
  return first?.error ? { error: `Saved, but the first copy did not finish. ${first.error}` } : null;
}

async function runSync(workspaceId: string): Promise<{ error?: string } | void> {
  const outcome = await runJobNow(LICENSING_JOB);
  revalidate();
  if (outcome.status === "skipped") return { error: "A sync is already running. Look again in a minute." };
  if (outcome.status === "failed") return { error: "The sync stopped part way. Try again." };
  const integration = await getIntegration(workspaceId, "licensing");
  if (integration?.status === "error") return { error: integration.lastError ?? "The sync did not work." };
}

/** Anyone may ask for fresh figures. */
export async function syncLicensingNow(): Promise<{ error?: string } | void> {
  const workspace = await requireCurrentWorkspace();
  return runSync(workspace.id);
}

/** Believes an answer that left out most of what we had, and marks those records as gone. */
export async function acceptMissingRecords(): Promise<{ error?: string } | void> {
  const workspace = await requireWorkspaceAdmin();
  await updateSyncState(workspace.id, () => ({ acceptMissing: true }));
  return runSync(workspace.id);
}

export async function removeLicensingConnection(): Promise<{ error?: string } | void> {
  const workspace = await requireWorkspaceAdmin();
  const mine = and(eq(integrations.workspaceId, workspace.id), eq(integrations.provider, "licensing"));
  await db.transaction(async (tx) => {
    // Waits for a sync that is saving, and stops one that is still waiting for an answer.
    const [row] = await tx.select({ config: integrations.config }).from(integrations).where(mine).for("update");
    if (!row) return;
    const accounts = await tx
      .delete(licenceAccounts)
      .where(eq(licenceAccounts.workspaceId, workspace.id))
      .returning({ name: licenceAccounts.name, externalId: licenceAccounts.externalId, organizationId: licenceAccounts.organizationId });
    const gone = await tx
      .delete(invoices)
      .where(and(eq(invoices.workspaceId, workspace.id), eq(invoices.source, "licensing")))
      .returning({ id: invoices.id });
    await tx.delete(integrations).where(mine);
    await audit(
      {
        workspaceId: workspace.id,
        actorId: workspace.userId,
        via: "web",
        action: "integration.removed",
        entityType: "integration",
        summary: `Removed the licensing portal, with the copies of ${accounts.length} accounts and ${gone.length} invoices`,
        // Which company each account belonged to is the part a person did by hand.
        before: { url: row.config.url, accounts },
      },
      tx,
    );
  });
  revalidate();
}
