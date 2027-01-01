import "server-only";
import { and, asc, count, eq, inArray, isNull, ne, notInArray } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  authUsers,
  contacts,
  contracts,
  deals,
  emailSends,
  mailboxes,
  organizations,
  projectMilestones,
  projectRisks,
  projects,
  sequenceEnrollments,
  tasks,
  workspaceInvites,
  workspaceMembers,
  workspaces,
} from "@/lib/db/schema";
import { disconnectPerson } from "@/lib/oauth/connections";

import type { WorkspaceRole } from "./current";
import { displayNameFromEmail } from "./display-name";
import { canManage, grantableRoles, roleLabel } from "./team-rules";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const CLOSED_DEALS = ["won" as const, "lost" as const];
const CLOSED_TASKS = ["done" as const, "cancelled" as const];

export type Actor = { workspaceId: string; userId: string };

/** Something the person can be told. Thrown inside a transaction so that it undoes the lot. */
export class TeamError extends Error {}

/**
 * Takes turns: every change to who is in a workspace locks its row first. Two
 * owners demoting each other at the same moment would otherwise both see one
 * owner left and both succeed. The actor's role is read again under the lock,
 * because the page that offered the button may be out of date.
 */
export async function lockTeam(tx: Tx, { workspaceId, userId }: Actor): Promise<WorkspaceRole> {
  await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("update");
  const actor = await member(tx, workspaceId, userId);
  if (!actor || actor.role === "member") throw new TeamError("Only an owner or admin can do that.");
  return actor.role;
}

async function member(tx: Tx, workspaceId: string, userId: string) {
  const [row] = await tx
    .select({ role: workspaceMembers.role, email: authUsers.email, joinedAt: workspaceMembers.createdAt })
    .from(workspaceMembers)
    .innerJoin(authUsers, eq(authUsers.id, workspaceMembers.userId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  return row ? { ...row, role: row.role as WorkspaceRole, name: displayNameFromEmail(row.email) } : null;
}

/** The person being changed, if the actor may change them and an owner would be left. */
async function manageable(tx: Tx, actor: Actor, actorRole: WorkspaceRole, targetId: string, staysOwner: boolean) {
  const target = await member(tx, actor.workspaceId, targetId);
  if (!target) throw new TeamError("That person is not in the team any more.");
  if (!canManage(actorRole, target.role)) throw new TeamError("Only an owner can change another owner.");
  if (target.role === "owner" && !staysOwner) {
    const [{ n }] = await tx
      .select({ n: count() })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, actor.workspaceId),
          eq(workspaceMembers.role, "owner"),
          ne(workspaceMembers.userId, targetId),
        ),
      );
    if (n === 0) throw new TeamError("There has to be at least one owner. Make somebody else an owner first.");
  }
  return target;
}

/** An invite is worth what its sender may give out now, not what they could when they sent it. */
async function revokeInvitesFrom(tx: Tx, workspaceId: string, userId: string, stillGrantable: WorkspaceRole[]) {
  await tx
    .update(workspaceInvites)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(workspaceInvites.workspaceId, workspaceId),
        eq(workspaceInvites.invitedBy, userId),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
        stillGrantable.length ? notInArray(workspaceInvites.role, stillGrantable) : undefined,
      ),
    );
}

export async function changeRole(actor: Actor, targetId: string, role: WorkspaceRole): Promise<void> {
  await db.transaction(async (tx) => {
    const actorRole = await lockTeam(tx, actor);
    const target = await manageable(tx, actor, actorRole, targetId, role === "owner");
    if (!grantableRoles(actorRole).includes(role)) throw new TeamError("Only an owner can make somebody an owner.");
    if (target.role === role) return;
    await tx
      .update(workspaceMembers)
      .set({ role })
      .where(and(eq(workspaceMembers.workspaceId, actor.workspaceId), eq(workspaceMembers.userId, targetId)));
    await revokeInvitesFrom(tx, actor.workspaceId, targetId, grantableRoles(role));
    await audit(
      {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        via: "web",
        action: "member.role_changed",
        entityType: "member",
        entityId: targetId,
        summary: `Changed ${target.name} from ${roleLabel(target.role)} to ${roleLabel(role)}`,
        before: { email: target.email, role: target.role },
      },
      tx,
    );
  });
}

/**
 * Takes somebody out of the workspace. Everything they made stays. Work that is
 * still open goes to `heirId`, or to nobody, and whatever acts in their name is
 * cut off: their mailbox, the emails waiting to go from it, their AI
 * connections and the invites they sent.
 */
export async function removeMember(actor: Actor, targetId: string, heirId: string | null): Promise<void> {
  const { workspaceId } = actor;
  await db.transaction(async (tx) => {
    const actorRole = await lockTeam(tx, actor);
    const target = await manageable(tx, actor, actorRole, targetId, false);
    const heir = heirId ? await member(tx, workspaceId, heirId) : null;
    if (heirId && (!heir || heirId === targetId)) {
      throw new TeamError("Choose somebody in the team to take over their work.");
    }

    const handedOver = await handOver(tx, workspaceId, targetId, heirId);

    const boxes = await tx
      .update(mailboxes)
      .set({
        tokensEnc: "",
        status: "disconnected",
        lastError: `Disconnected when ${target.name} left the team`,
        updatedAt: new Date(),
      })
      .where(and(eq(mailboxes.workspaceId, workspaceId), eq(mailboxes.userId, targetId)))
      .returning({ id: mailboxes.id, email: mailboxes.email });
    if (boxes.length > 0) {
      const ids = boxes.map((b) => b.id);
      await tx
        .update(sequenceEnrollments)
        .set({
          status: "stopped",
          stoppedReason: `${target.name} left the team`,
          nextRunAt: null,
          finishedAt: new Date(),
        })
        .where(
          and(
            eq(sequenceEnrollments.workspaceId, workspaceId),
            inArray(sequenceEnrollments.mailboxId, ids),
            eq(sequenceEnrollments.status, "active"),
          ),
        );
      await tx
        .update(emailSends)
        .set({ status: "failed", failureReason: `Not sent: ${target.name} left the team` })
        .where(
          and(
            eq(emailSends.workspaceId, workspaceId),
            inArray(emailSends.mailboxId, ids),
            eq(emailSends.status, "queued"),
            isNull(emailSends.claimedAt),
          ),
        );
    }

    const connections = await disconnectPerson(tx, { workspaceId, userId: targetId });
    await revokeInvitesFrom(tx, workspaceId, targetId, []);
    await tx
      .delete(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, targetId)));
    await audit(
      {
        workspaceId,
        actorId: actor.userId,
        via: "web",
        action: "member.removed",
        entityType: "member",
        entityId: targetId,
        summary: `Removed ${target.name} from the team`,
        before: {
          email: target.email,
          role: target.role,
          joinedAt: target.joinedAt,
          workWentTo: heir?.email ?? null,
          handedOver,
          mailboxesDisconnected: boxes.map((b) => b.email),
          aiConnectionsEnded: connections,
        },
      },
      tx,
    );
  });
}

/**
 * Gives one person's open work to another. Finished work keeps its owner, or
 * last year's reports would change.
 */
async function handOver(tx: Tx, workspaceId: string, from: string, to: string | null) {
  const updatedAt = new Date();
  const moved = async (query: Promise<unknown[]>) => (await query).length;
  return {
    deals: await moved(
      tx
        .update(deals)
        .set({ ownerId: to, updatedAt })
        .where(and(eq(deals.workspaceId, workspaceId), eq(deals.ownerId, from), notInArray(deals.stage, CLOSED_DEALS)))
        .returning({ id: deals.id }),
    ),
    tasks: await moved(
      tx
        .update(tasks)
        .set({ assignedTo: to, updatedAt })
        .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.assignedTo, from), notInArray(tasks.status, CLOSED_TASKS)))
        .returning({ id: tasks.id }),
    ),
    projects: await moved(
      tx
        .update(projects)
        .set({ ownerId: to, updatedAt })
        .where(and(eq(projects.workspaceId, workspaceId), eq(projects.ownerId, from), ne(projects.status, "completed")))
        .returning({ id: projects.id }),
    ),
    milestones: await moved(
      tx
        .update(projectMilestones)
        .set({ ownerId: to, updatedAt })
        .where(
          and(
            eq(projectMilestones.workspaceId, workspaceId),
            eq(projectMilestones.ownerId, from),
            isNull(projectMilestones.completedAt),
          ),
        )
        .returning({ id: projectMilestones.id }),
    ),
    risks: await moved(
      tx
        .update(projectRisks)
        .set({ ownerId: to, updatedAt })
        .where(
          and(eq(projectRisks.workspaceId, workspaceId), eq(projectRisks.ownerId, from), isNull(projectRisks.resolvedAt)),
        )
        .returning({ id: projectRisks.id }),
    ),
    contracts: await moved(
      tx
        .update(contracts)
        .set({ ownerId: to, updatedAt })
        .where(and(eq(contracts.workspaceId, workspaceId), eq(contracts.ownerId, from), eq(contracts.status, "active")))
        .returning({ id: contracts.id }),
    ),
    companies: await moved(
      tx
        .update(organizations)
        .set({ ownerId: to, updatedAt })
        .where(and(eq(organizations.workspaceId, workspaceId), eq(organizations.ownerId, from)))
        .returning({ id: organizations.id }),
    ),
    contacts: await moved(
      tx
        .update(contacts)
        .set({ ownerId: to, updatedAt })
        .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.ownerId, from)))
        .returning({ id: contacts.id }),
    ),
  };
}

export type TeamMember = {
  id: string;
  name: string;
  email: string | null;
  role: WorkspaceRole;
  joinedAt: Date;
  openDeals: number;
  openTasks: number;
  mailbox: "active" | "needs_reconnect" | "paused" | null;
};

/** Everybody in the workspace, with what would need a new home if they left. */
export async function getTeam(workspaceId: string): Promise<TeamMember[]> {
  const [people, openDeals, openTasks, boxes] = await Promise.all([
    db
      .select({
        id: workspaceMembers.userId,
        email: authUsers.email,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(authUsers, eq(authUsers.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(asc(workspaceMembers.createdAt)),
    db
      .select({ id: deals.ownerId, n: count() })
      .from(deals)
      .where(and(eq(deals.workspaceId, workspaceId), notInArray(deals.stage, CLOSED_DEALS)))
      .groupBy(deals.ownerId),
    db
      .select({ id: tasks.assignedTo, n: count() })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), notInArray(tasks.status, CLOSED_TASKS)))
      .groupBy(tasks.assignedTo),
    db
      .select({ userId: mailboxes.userId, status: mailboxes.status })
      .from(mailboxes)
      .where(eq(mailboxes.workspaceId, workspaceId)),
  ]);
  const number = (rows: Array<{ id: string | null; n: number }>, id: string) => rows.find((r) => r.id === id)?.n ?? 0;
  const mailboxOf = (userId: string) => {
    const status = boxes.find((b) => b.userId === userId)?.status;
    return status && status !== "disconnected" ? status : null;
  };
  return people.map((p) => ({
    ...p,
    role: p.role as WorkspaceRole,
    name: displayNameFromEmail(p.email),
    openDeals: number(openDeals, p.id),
    openTasks: number(openTasks, p.id),
    mailbox: mailboxOf(p.id),
  }));
}
