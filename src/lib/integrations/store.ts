import "server-only";
import { and, eq } from "drizzle-orm";

import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { integrations, type IntegrationProvider } from "@/lib/db/schema";
import { ofRealWorkspace } from "@/lib/workspace/real";

// Connections to other services, one per provider per workspace, entered in
// Settings → Integrations. `config` is fine to show on a page. `secret` is
// encrypted at rest and must stay on the server. A demo workspace has none.

export type Integration = Omit<typeof integrations.$inferSelect, "secretEnc"> & {
  hasSecret: boolean;
};

const mine = (workspaceId: string, provider: IntegrationProvider) =>
  and(
    eq(integrations.workspaceId, workspaceId),
    eq(integrations.provider, provider),
    ofRealWorkspace(integrations.workspaceId),
  );

/** Everything about a connection except its secret. Safe to pass to a client component. */
export async function getIntegration(
  workspaceId: string,
  provider: IntegrationProvider,
): Promise<Integration | null> {
  const [row] = await db.select().from(integrations).where(mine(workspaceId, provider)).limit(1);
  if (!row) return null;
  const { secretEnc, ...rest } = row;
  return { ...rest, hasSecret: Boolean(secretEnc) };
}

/** The decrypted secret, or null if there is none or it can no longer be read. */
export async function getIntegrationSecret(
  workspaceId: string,
  provider: IntegrationProvider,
): Promise<string | null> {
  const [row] = await db
    .select({ secretEnc: integrations.secretEnc })
    .from(integrations)
    .where(mine(workspaceId, provider))
    .limit(1);
  if (!row?.secretEnc) return null;
  try {
    return decryptSecret(row.secretEnc);
  } catch {
    await setIntegrationStatus(
      workspaceId,
      provider,
      "error",
      "The saved key cannot be read. Enter it again.",
    );
    return null;
  }
}

/** Creates or updates a connection. Leave `secret` undefined to keep the saved one. */
export async function saveIntegration(args: {
  workspaceId: string;
  provider: IntegrationProvider;
  config: Record<string, string>;
  secret?: string;
  userId: string;
}): Promise<void> {
  const secretEnc = args.secret ? encryptSecret(args.secret) : undefined;
  await db
    .insert(integrations)
    .values({
      workspaceId: args.workspaceId,
      provider: args.provider,
      config: args.config,
      secretEnc: secretEnc ?? null,
      createdBy: args.userId,
    })
    .onConflictDoUpdate({
      target: [integrations.workspaceId, integrations.provider],
      set: {
        config: args.config,
        ...(secretEnc ? { secretEnc } : {}),
        status: "connected",
        lastError: null,
        updatedAt: new Date(),
      },
    });
}

export async function deleteIntegration(workspaceId: string, provider: IntegrationProvider) {
  await db.delete(integrations).where(mine(workspaceId, provider));
}

/** Records how the last sync or call went, for the settings page. */
export async function setIntegrationStatus(
  workspaceId: string,
  provider: IntegrationProvider,
  status: "connected" | "error",
  error: string | null = null,
) {
  await db
    .update(integrations)
    .set({
      status,
      lastError: error?.slice(0, 500) ?? null,
      updatedAt: new Date(),
      ...(status === "connected" ? { lastSyncedAt: new Date() } : {}),
    })
    .where(mine(workspaceId, provider));
}

/** It has just done what it was asked, so what was wrong before is over. */
export async function clearIntegrationError(workspaceId: string, provider: IntegrationProvider) {
  await db
    .update(integrations)
    .set({ status: "connected", lastError: null, updatedAt: new Date() })
    .where(and(mine(workspaceId, provider), eq(integrations.status, "error")));
}

/** Every workspace with a working connection to a provider, for sync jobs. */
export async function workspacesWith(provider: IntegrationProvider): Promise<string[]> {
  const rows = await db
    .select({ workspaceId: integrations.workspaceId, status: integrations.status })
    .from(integrations)
    .where(and(eq(integrations.provider, provider), ofRealWorkspace(integrations.workspaceId)));
  return rows.filter((r) => r.status !== "disabled").map((r) => r.workspaceId);
}
