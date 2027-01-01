import "server-only";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";

import { appUrl } from "@/lib/app-url";
import { audit } from "@/lib/audit";
import { randomToken, sha256 } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { authUsers, workspaceInvites, workspaceMembers, workspaces } from "@/lib/db/schema";

import type { WorkspaceRole } from "./current";
import { displayNameFromEmail } from "./display-name";
import { ofRealWorkspace } from "./real";
import { lockTeam, TeamError, type Actor } from "./team";
import { grantableRoles, inviteState, roleLabel, type InviteState } from "./team-rules";

// An invite is a link with a random token in it. Only the token's hash is
// stored, so a link can be shown once, when it is made. Sending it again means
// making a new one, which stops the old one working.

export const INVITE_DAYS = 7;

const inviteLink = (token: string) => appUrl(`/join/${token}`);
const expiry = () => new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
const open = () => and(isNull(workspaceInvites.acceptedAt), isNull(workspaceInvites.revokedAt));

/** Invites somebody, or replaces the invite they have not used yet. Returns the link to give them. */
export async function inviteToTeam(actor: Actor, email: string, role: WorkspaceRole): Promise<string> {
  const { workspaceId, userId } = actor;
  const token = randomToken(32);
  await db.transaction(async (tx) => {
    const actorRole = await lockTeam(tx, actor);
    if (!grantableRoles(actorRole).includes(role)) throw new TeamError("Only an owner can invite an owner.");
    const [already] = await tx
      .select({ id: authUsers.id })
      .from(workspaceMembers)
      .innerJoin(authUsers, eq(authUsers.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(sql`lower(${authUsers.email})`, email)));
    if (already) throw new TeamError(`${email} is already in the team.`);

    await tx
      .update(workspaceInvites)
      .set({ revokedAt: new Date() })
      .where(and(eq(workspaceInvites.workspaceId, workspaceId), eq(workspaceInvites.email, email), open()));
    const [invite] = await tx
      .insert(workspaceInvites)
      .values({ workspaceId, email, role, tokenHash: sha256(token), invitedBy: userId, expiresAt: expiry() })
      .returning({ id: workspaceInvites.id });
    await audit(
      {
        workspaceId,
        actorId: userId,
        via: "web",
        action: "member.invited",
        entityType: "invite",
        entityId: invite.id,
        summary: `Invited ${email} as ${roleLabel(role).toLowerCase()}`,
      },
      tx,
    );
  });
  return inviteLink(token);
}

/** A new link and another seven days for an invite nobody has used. The old link stops working. */
export async function renewInvite(actor: Actor, inviteId: string): Promise<string> {
  const token = randomToken(32);
  await changeOpenInvite(actor, inviteId, { tokenHash: sha256(token), expiresAt: expiry(), invitedBy: actor.userId }, {
    action: "member.invited",
    summary: (email) => `Made a new invite link for ${email}`,
  });
  return inviteLink(token);
}

export async function revokeInvite(actor: Actor, inviteId: string): Promise<void> {
  await changeOpenInvite(actor, inviteId, { revokedAt: new Date() }, {
    action: "member.invite_cancelled",
    summary: (email) => `Cancelled the invite for ${email}`,
  });
}

async function changeOpenInvite(
  actor: Actor,
  inviteId: string,
  changes: Partial<typeof workspaceInvites.$inferInsert>,
  log: { action: string; summary: (email: string) => string },
): Promise<void> {
  const { workspaceId, userId } = actor;
  await db.transaction(async (tx) => {
    const actorRole = await lockTeam(tx, actor);
    const [invite] = await tx
      .update(workspaceInvites)
      .set(changes)
      .where(and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, workspaceId), open()))
      .returning({ email: workspaceInvites.email, role: workspaceInvites.role });
    if (!invite) throw new TeamError("That invite was already used or cancelled.");
    if (!grantableRoles(actorRole).includes(invite.role)) {
      throw new TeamError("Only an owner can change an owner's invite.");
    }
    await audit(
      {
        workspaceId,
        actorId: userId,
        via: "web",
        action: log.action,
        entityType: "invite",
        entityId: inviteId,
        summary: log.summary(invite.email),
      },
      tx,
    );
  });
}

/** Invites nobody has used or cancelled, run out or not, newest first. */
export async function getOpenInvites(workspaceId: string) {
  const rows = await db
    .select({
      id: workspaceInvites.id,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      createdAt: workspaceInvites.createdAt,
      invitedBy: authUsers.email,
    })
    .from(workspaceInvites)
    .leftJoin(authUsers, eq(authUsers.id, workspaceInvites.invitedBy))
    .where(and(eq(workspaceInvites.workspaceId, workspaceId), open()))
    .orderBy(desc(workspaceInvites.createdAt));
  return rows.map(({ invitedBy, ...invite }) => ({
    ...invite,
    invitedBy: invitedBy ? displayNameFromEmail(invitedBy) : null,
    hasRunOut: invite.expiresAt <= new Date(),
  }));
}

export type InviteForJoining = {
  id: string;
  state: InviteState;
  email: string;
  role: WorkspaceRole;
  workspaceId: string;
  workspaceName: string;
  invitedBy: string | null;
  /** Whether that address already has an account, and so a password. */
  hasAccount: boolean;
};

/** What the holder of a link may see. Null if there is no such invite. */
export async function findInvite(token: string): Promise<InviteForJoining | null> {
  const [row] = await db
    .select({ invite: workspaceInvites, workspaceName: workspaces.name, invitedBy: authUsers.email })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .leftJoin(authUsers, eq(authUsers.id, workspaceInvites.invitedBy))
    .where(and(eq(workspaceInvites.tokenHash, sha256(token)), ofRealWorkspace(workspaceInvites.workspaceId)));
  if (!row) return null;
  const [account] = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(eq(sql`lower(${authUsers.email})`, row.invite.email));
  return {
    id: row.invite.id,
    state: inviteState(row.invite),
    email: row.invite.email,
    role: row.invite.role,
    workspaceId: row.invite.workspaceId,
    workspaceName: row.workspaceName,
    invitedBy: row.invitedBy ? displayNameFromEmail(row.invitedBy) : null,
    hasAccount: Boolean(account),
  };
}

/**
 * Lets somebody in. The invite is used up by the same statement that checks it
 * is still good, so it works once however often the button is pressed. Returns
 * false if it is not good any more, or was for somebody else.
 */
export async function acceptInvite(
  inviteId: string,
  user: { id: string; email: string },
): Promise<{ workspaceId: string } | null> {
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .update(workspaceInvites)
      .set({ acceptedAt: new Date(), acceptedBy: user.id })
      .where(
        and(
          eq(workspaceInvites.id, inviteId),
          eq(workspaceInvites.email, user.email.toLowerCase()),
          open(),
          gt(workspaceInvites.expiresAt, new Date()),
          ofRealWorkspace(workspaceInvites.workspaceId),
        ),
      )
      .returning();
    if (!invite) return null;
    // Somebody who is already in keeps the role they have.
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId: invite.workspaceId, userId: user.id, role: invite.role })
      .onConflictDoNothing();
    await audit(
      {
        workspaceId: invite.workspaceId,
        actorId: user.id,
        via: "web",
        action: "member.joined",
        entityType: "member",
        entityId: user.id,
        summary: `${displayNameFromEmail(user.email)} joined as ${roleLabel(invite.role).toLowerCase()}`,
      },
      tx,
    );
    return { workspaceId: invite.workspaceId };
  });
}
