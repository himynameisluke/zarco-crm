import "server-only";

import type { CampaignFormProps } from "@/components/campaigns/campaign-form";

import { getMailbox, getOwnMailbox, type Campaign } from "./campaigns";
import { listLists } from "./lists";
import { MAILBOX_LIMITS } from "./pacing";
import { getResendConnection } from "./resend-settings";
import { templateOptions } from "./templates";

/** Everything the campaign form offers to choose from. */
export async function campaignFormOptions(
  workspaceId: string,
  userId: string,
  campaign: Campaign | null,
): Promise<Omit<CampaignFormProps, "values" | "campaignId" | "version">> {
  const [{ lists }, templates, connection, own, current] = await Promise.all([
    listLists(workspaceId, { query: "", limit: 500, offset: 0 }),
    templateOptions(workspaceId),
    getResendConnection(workspaceId),
    getOwnMailbox(workspaceId, userId),
    getMailbox(workspaceId, campaign?.mailboxId ?? null),
  ]);
  const mailboxes = own ? [{ id: own.id, label: `Your own mailbox (${own.email})` }] : [];
  if (current && current.id !== own?.id) {
    mailboxes.push({ id: current.id, label: `${current.email} (only they can press Send)` });
  }
  return {
    lists: lists.map(({ list, counts }) => ({ id: list.id, name: list.name, reachable: counts.reachable })),
    templates,
    resend: connection ? { domains: connection.domains, fromEmail: connection.fromEmail } : null,
    mailboxes,
    mailboxLimits: MAILBOX_LIMITS,
  };
}
