"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { formErrors, formValues, type FormState } from "@/lib/forms";
import { isUuid } from "@/lib/ids";
import { requireRealWorkspaceAdmin, requireWorkspaceAdmin, type CurrentWorkspace, type WorkspaceRole } from "@/lib/workspace/current";
import { inviteToTeam, renewInvite, revokeInvite } from "@/lib/workspace/invites";
import { changeRole, removeMember, TeamError } from "@/lib/workspace/team";
import { ROLES } from "@/lib/workspace/team-rules";

const roleField = z.enum(["member", "admin", "owner"], { error: "Choose a role" });
const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter their email address").max(320),
  role: roleField,
});

/** Runs a change to the team and turns a refusal into something to show. */
async function attempt<T>(change: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    const value = await change();
    revalidatePath("/settings/team");
    return { value };
  } catch (error) {
    if (error instanceof TeamError) return { error: error.message };
    throw error;
  }
}

export type InviteResult = { link: string; email: string } | NonNullable<FormState>;

export async function invite(formData: FormData): Promise<InviteResult> {
  const workspace = await requireRealWorkspaceAdmin();
  const parsed = inviteSchema.safeParse(formValues(formData));
  if (!parsed.success) return formErrors(parsed.error);
  const { email, role } = parsed.data;
  const result = await attempt(() => inviteToTeam(actor(workspace), email, role));
  return "error" in result ? result : { link: result.value, email };
}

export async function makeNewLink(inviteId: string): Promise<{ link: string } | { error: string }> {
  const workspace = await requireRealWorkspaceAdmin();
  if (!isUuid(inviteId)) return { error: "That invite does not exist." };
  const result = await attempt(() => renewInvite(actor(workspace), inviteId));
  return "error" in result ? result : { link: result.value };
}

export async function cancelInvite(inviteId: string): Promise<{ error?: string }> {
  const workspace = await requireWorkspaceAdmin();
  if (!isUuid(inviteId)) return { error: "That invite does not exist." };
  const result = await attempt(() => revokeInvite(actor(workspace), inviteId));
  return "error" in result ? result : {};
}

export async function setRole(userId: string, role: WorkspaceRole): Promise<{ error?: string }> {
  const workspace = await requireWorkspaceAdmin();
  if (!isUuid(userId) || !ROLES.some((r) => r.value === role)) return { error: "Choose a role." };
  const result = await attempt(() => changeRole(actor(workspace), userId, role));
  return "error" in result ? result : {};
}

export async function remove(userId: string, heirId: string | null): Promise<{ error?: string }> {
  const workspace = await requireWorkspaceAdmin();
  if (!isUuid(userId) || (heirId !== null && !isUuid(heirId))) return { error: "Choose somebody in the team." };
  const result = await attempt(() => removeMember(actor(workspace), userId, heirId));
  if ("error" in result) return result;
  // Somebody who has just left has no business on this page.
  if (userId === workspace.userId) redirect("/");
  return {};
}

function actor(workspace: CurrentWorkspace) {
  return { workspaceId: workspace.id, userId: workspace.userId };
}
