"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { isUuid } from "@/lib/ids";
import { disconnectClient, getConnections } from "@/lib/oauth/connections";
import { requireCurrentWorkspace, requireWorkspaceAdmin } from "@/lib/workspace/current";
import { saveWorkspaceSettings } from "@/lib/workspace/settings";

/** Ends a connection: your own, or anybody's in the workspace if you are an owner. */
export async function disconnect(userId: string, clientId: string): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  if (!isUuid(userId) || !isUuid(clientId)) return { error: "That connection does not exist." };
  const isOwn = userId === workspace.userId;
  if (!isOwn && workspace.role !== "owner") return { error: "Only an owner can end somebody else's connection." };
  const connection = (await getConnections(workspace.id, userId)).find((c) => c.clientId === clientId);
  if (!connection) return { error: "That connection has already ended. Reload the page." };

  await db.transaction(async (tx) => {
    const ended = await disconnectClient(tx, { workspaceId: workspace.id, userId, clientId });
    if (ended === 0) return;
    await audit(
      {
        workspaceId: workspace.id,
        actorId: workspace.userId,
        via: "web",
        action: "assistant.disconnected",
        entityType: "assistant",
        entityId: clientId,
        summary: `Disconnected “${connection.clientName}”${isOwn ? "" : `, which ${connection.userName} had connected`}`,
        before: { userId, clientId },
      },
      tx,
    );
  });
  revalidatePath("/settings/mcp");
  return {};
}

/** Whether assistants may send email and quotes at all, for the whole workspace. */
export async function setAssistantMaySend(allowed: boolean): Promise<{ error?: string }> {
  const workspace = await requireWorkspaceAdmin();
  const assistantMaySend = allowed === true;
  await saveWorkspaceSettings(workspace.id, { assistantMaySend });
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    action: "assistant.sending_changed",
    summary: assistantMaySend
      ? "Let assistants send email and quotes"
      : "Stopped assistants sending email and quotes",
  });
  revalidatePath("/settings/mcp");
  return {};
}
