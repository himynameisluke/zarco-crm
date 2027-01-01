import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";

import { getSessionUser, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { workspaceMembers, workspaces } from "@/lib/db/schema";

import { isFromAnotherWorkspace } from "./opened-in";

// Which workspace this request works in:
//
//   1. the `currentWorkspaceId` cookie, set when someone switches workspace
//   2. otherwise the first workspace they joined
//   3. otherwise none: they have an account but nobody has let them in
//
// Membership is checked every time, so a cookie for a workspace they have left
// counts as no cookie.
//
// An action from a page that shows another workspace than this is refused.

export const CURRENT_WORKSPACE_COOKIE = "currentWorkspaceId";

/** How that cookie is set. It lasts a year: the choice stays until they change it. */
export const workspaceCookie = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
} as const;

export type WorkspaceRole = "owner" | "admin" | "member";

export type CurrentWorkspace = {
  id: string;
  name: string;
  type: "real" | "demo";
  slug: string;
  userId: string;
  role: WorkspaceRole;
};

/** Null if the caller is not signed in or belongs to no workspace. */
export const getCurrentWorkspace = cache(async (): Promise<CurrentWorkspace | null> => {
  const user = await getSessionUser();
  if (!user) return null;

  const cookieId = (await cookies()).get(CURRENT_WORKSPACE_COOKIE)?.value;
  const mine = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      type: workspaces.type,
      role: workspaceMembers.role,
    })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, user.id)),
    )
    .orderBy(workspaces.createdAt);

  const current = mine.find((w) => w.id === cookieId) ?? mine[0];
  if (!current) return null;
  if (isFromAnotherWorkspace(await headers(), current.id)) {
    throw new Error("This page shows another workspace than the current one");
  }
  return { ...current, role: current.role as WorkspaceRole, userId: user.id };
});

/**
 * The current workspace, for pages and server actions. Sends people who are
 * not signed in to the login page, and people with no workspace to /welcome.
 *
 * redirect() works by throwing, so do not call this inside a try/catch.
 */
export async function requireCurrentWorkspace(): Promise<CurrentWorkspace> {
  await requireUser();
  const workspace = await getCurrentWorkspace();
  if (workspace) return workspace;
  redirect("/welcome");
}

/** Like requireCurrentWorkspace, for things only an owner or admin may do. */
export async function requireWorkspaceAdmin(): Promise<CurrentWorkspace> {
  const workspace = await requireCurrentWorkspace();
  if (workspace.role === "member") {
    throw new Error("Only an owner or admin can do that");
  }
  return workspace;
}

/**
 * Like requireWorkspaceAdmin, for connecting other services, letting people in
 * and background work. None of that is for a demo, whose owner made it for
 * themselves. Pages do not offer it there.
 */
export async function requireRealWorkspaceAdmin(): Promise<CurrentWorkspace> {
  const workspace = await requireWorkspaceAdmin();
  if (workspace.type !== "real") throw new Error("A demo workspace cannot do that");
  return workspace;
}

/**
 * Returns the given user's primary (earliest-created) workspace id, or null
 * if they aren't a member of any. For MCP tools and other callers that have no
 * workspace cookie.
 */
export async function getPrimaryWorkspaceIdForUser(
  userId: string,
): Promise<string | null> {
  const [primary] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .orderBy(workspaces.createdAt)
    .limit(1);
  return primary?.id ?? null;
}
