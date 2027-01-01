import type { WorkspaceRole } from "./current";

// Who may do what to whom. Pure, so the pages that show the controls and the
// actions that carry them out use the same rules.

export const ROLES: Array<{ value: WorkspaceRole; label: string; can: string }> = [
  { value: "member", label: "Member", can: "Works with every record. Cannot change company settings or the team." },
  { value: "admin", label: "Admin", can: "Also manages the team, connections and company details." },
  { value: "owner", label: "Owner", can: "Also manages other owners, and everyone’s AI connections." },
];

export const roleLabel = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role;

/** The roles somebody may give out. Nobody can hand out more than they have. */
export function grantableRoles(actor: WorkspaceRole): WorkspaceRole[] {
  if (actor === "owner") return ["member", "admin", "owner"];
  if (actor === "admin") return ["member", "admin"];
  return [];
}

/** Whether somebody may change the role of, or remove, a person with this role. */
export function canManage(actor: WorkspaceRole, target: WorkspaceRole): boolean {
  return grantableRoles(actor).includes(target);
}

/** Whether somebody in these workspaces may make a demo: they look after a real one, and have no demo yet. */
export function canMakeDemo(mine: { type: "real" | "demo"; role: string }[]): boolean {
  return mine.some((w) => w.type === "real" && w.role !== "member") && !mine.some((w) => w.type === "demo");
}

export type InviteState = "pending" | "accepted" | "revoked" | "expired";

export function inviteState(
  invite: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date = new Date(),
): InviteState {
  if (invite.acceptedAt) return "accepted";
  if (invite.revokedAt) return "revoked";
  return invite.expiresAt <= now ? "expired" : "pending";
}
