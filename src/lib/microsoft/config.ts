import "server-only";

import { appUrl } from "@/lib/app-url";
import { getIntegration, getIntegrationSecret } from "@/lib/integrations/store";

// Where Microsoft is. Both can be pointed at a stand-in for testing.

const trimmed = (url: string) => url.replace(/\/+$/, "");

export const loginUrl = () => trimmed(process.env.MICROSOFT_LOGIN_URL || "https://login.microsoftonline.com");
export const graphUrl = () => trimmed(process.env.MICROSOFT_GRAPH_URL || "https://graph.microsoft.com/v1.0");

/** The address registered with Microsoft. It must match to the letter. */
export const redirectUri = () => appUrl("/api/mailbox/callback");

/** Delegated permissions: what the CRM may do in the mailbox of the person who connects it. */
export const GRAPH_PERMISSIONS = ["User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.Read", "offline_access"];
export const SCOPE = ["openid", "profile", "email", ...GRAPH_PERMISSIONS].join(" ");

/** The Entra app registration an admin has entered in Settings. */
export type MicrosoftApp = { tenantId: string; clientId: string; clientSecret: string };

export async function getMicrosoftApp(workspaceId: string): Promise<MicrosoftApp | null> {
  const [integration, clientSecret] = await Promise.all([
    getIntegration(workspaceId, "microsoft"),
    getIntegrationSecret(workspaceId, "microsoft"),
  ]);
  const { tenantId, clientId } = integration?.config ?? {};
  return tenantId && clientId && clientSecret ? { tenantId, clientId, clientSecret } : null;
}

/** Whether this person can go and connect their mailbox now. A member has to wait until an admin has set Microsoft 365 up. */
export async function canConnectMailbox(workspace: { id: string; role: string }): Promise<boolean> {
  return workspace.role !== "member" || (await getMicrosoftApp(workspace.id)) !== null;
}
