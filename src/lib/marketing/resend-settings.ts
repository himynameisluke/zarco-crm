import "server-only";
import { and, eq } from "drizzle-orm";

import { appUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { integrations } from "@/lib/db/schema";
import { getIntegration, getIntegrationSecret, saveIntegration, setIntegrationStatus } from "@/lib/integrations/store";

import { domainCanSend, listDomains, type DomainLookup } from "./resend-api";

// The workspace's connection to Resend. integrations.secret holds both secrets
// as JSON; integrations.config holds the rest, and nothing secret.

type Secrets = { apiKey: string; webhookSecret?: string };

export type ResendConnection = {
  fromEmail: string;
  fromName: string;
  /** Domains Resend will send from, as of the last time we asked. Null if the key may not ask. */
  domains: string[] | null;
  hasWebhook: boolean;
  lastError: string | null;
};

async function readSecrets(workspaceId: string): Promise<Secrets | null> {
  const stored = await getIntegrationSecret(workspaceId, "resend");
  if (!stored) return null;
  try {
    const secrets = JSON.parse(stored) as Partial<Secrets>;
    return secrets.apiKey ? { apiKey: secrets.apiKey, webhookSecret: secrets.webhookSecret } : null;
  } catch {
    return null;
  }
}

/** What pages may show. Null if Resend is not connected. */
export async function getResendConnection(workspaceId: string): Promise<ResendConnection | null> {
  const row = await getIntegration(workspaceId, "resend");
  if (!row?.hasSecret || row.status === "disabled" || !row.config.fromEmail) return null;
  return {
    fromEmail: row.config.fromEmail,
    fromName: row.config.fromName ?? "",
    domains: row.config.domains === undefined ? null : row.config.domains.split(",").filter(Boolean),
    hasWebhook: row.config.webhook === "yes",
    lastError: row.status === "error" ? row.lastError : null,
  };
}

/** The key and the sender, for the transport. Server only. */
export async function getResendSender(workspaceId: string) {
  const [connection, secrets] = await Promise.all([getResendConnection(workspaceId), readSecrets(workspaceId)]);
  return connection && secrets ? { ...connection, apiKey: secrets.apiKey } : null;
}

export async function getWebhookSecret(workspaceId: string): Promise<string | null> {
  return (await readSecrets(workspaceId))?.webhookSecret ?? null;
}

/** Saves the connection. Leave a secret undefined to keep the saved one. */
export async function saveResendConnection(args: {
  workspaceId: string;
  userId: string;
  fromEmail: string;
  fromName: string;
  apiKey?: string;
  webhookSecret?: string;
  lookup: DomainLookup;
}) {
  const before = await readSecrets(args.workspaceId);
  const apiKey = args.apiKey ?? before?.apiKey;
  if (!apiKey) throw new Error("There is no API key to save");
  const webhookSecret = args.webhookSecret ?? before?.webhookSecret;
  await saveIntegration({
    workspaceId: args.workspaceId,
    provider: "resend",
    userId: args.userId,
    config: {
      fromEmail: args.fromEmail,
      fromName: args.fromName,
      ...(args.lookup.ok ? { domains: sendingDomains(args.lookup) } : {}),
      ...(webhookSecret ? { webhook: "yes" } : {}),
    },
    secret: JSON.stringify({ apiKey, webhookSecret } satisfies Secrets),
  });
}

const sendingDomains = (lookup: Extract<DomainLookup, { ok: true }>) =>
  lookup.domains.filter(domainCanSend).map((d) => d.name).join(",");

/**
 * Asks Resend which domains it will send from, and remembers the answer.
 * If it cannot be asked just now, the last answer stands.
 */
export async function refreshDomains(workspaceId: string): Promise<DomainLookup | null> {
  const secrets = await readSecrets(workspaceId);
  const row = await getIntegration(workspaceId, "resend");
  if (!secrets || !row) return null;
  const lookup = await listDomains(secrets.apiKey);
  if (lookup.ok) {
    await db
      .update(integrations)
      .set({ config: { ...row.config, domains: sendingDomains(lookup) } })
      .where(and(eq(integrations.workspaceId, workspaceId), eq(integrations.provider, "resend")));
  }
  if (lookup.ok || lookup.sendOnly) await setIntegrationStatus(workspaceId, "resend", "connected");
  return lookup;
}

export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();

/**
 * Whether email may leave from this address: its domain is one Resend has
 * checked we own. When the key may not look that up, only the domain an admin
 * entered in Settings will do.
 */
export function maySendFrom(email: string, connection: ResendConnection): boolean {
  const domain = domainOf(email);
  return connection.domains ? connection.domains.includes(domain) : domain === domainOf(connection.fromEmail);
}

export const webhookUrl = (workspaceId: string) => appUrl(`/api/webhooks/resend?workspace=${workspaceId}`);
