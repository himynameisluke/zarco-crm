"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { MOST_PRIVATE, readPrivateEntry } from "@/lib/email/private";
import { countPrivate, keepPrivate, stopKeepingPrivate, type PrivateCount } from "@/lib/email/private-mail";
import { loadUs } from "@/lib/email/threads";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

// What somebody keeps out of the CRM from their own mailbox. Every action works
// on the mailbox of whoever calls it, and no action tells of anybody else's.

async function read(typed: unknown) {
  const workspace = await requireCurrentWorkspace();
  const who = { workspaceId: workspace.id, userId: workspace.userId };
  return { who, parsed: readPrivateEntry(String(typed ?? ""), await loadUs(workspace.id)) };
}

/** What keeping this private would take out of the CRM, for the question before it is done. */
export async function checkPrivate(typed: string): Promise<{ error: string } | ({ entry: string } & PrivateCount)> {
  const { who, parsed } = await read(typed);
  return "error" in parsed ? parsed : { entry: parsed.entry, ...(await countPrivate(who, parsed.entry)) };
}

/** Adds to the list and takes out what was stored. `listHref` is for a conversation, which may not be there afterwards. */
export async function addPrivate(typed: string, listHref?: string): Promise<{ error?: string }> {
  const { who, parsed } = await read(typed);
  if ("error" in parsed) return parsed;
  if (!(await keepPrivate(who, parsed.entry))) {
    return { error: `Connect your mailbox first. If it is connected, the list is full: it holds ${MOST_PRIVATE}.` };
  }
  revalidatePath("/", "layout");
  if (listHref) redirect(listHref.startsWith("/inbox") ? listHref : "/inbox");
  return {};
}

export async function removePrivate(entry: string): Promise<{ error?: string }> {
  const workspace = await requireCurrentWorkspace();
  await stopKeepingPrivate({ workspaceId: workspace.id, userId: workspace.userId }, String(entry));
  revalidatePath("/settings/integrations");
  return {};
}
