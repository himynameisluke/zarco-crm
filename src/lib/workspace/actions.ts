"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { workspaceMembers, workspaces } from "@/lib/db/schema";
import { getSessionUser, requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/ids";
import { CURRENT_WORKSPACE_COOKIE, requireCurrentWorkspace, workspaceCookie } from "./current";
import { seedDemoWorkspace } from "./seed-demo";

/** Opens another workspace the caller belongs to. */
export async function switchWorkspace(workspaceId: string): Promise<void> {
  const user = await requireUser();
  if (!isUuid(workspaceId)) throw new Error("No such workspace");

  const [membership] = await db
    .select({ workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, user.id),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new Error("Not a member of that workspace");
  }

  (await cookies()).set(CURRENT_WORKSPACE_COOKIE, workspaceId, workspaceCookie);

  revalidatePath("/", "layout");
  redirect("/");
}

/**
 * Makes a demo workspace full of made-up records, owned by the caller, and
 * opens it. One per person, and only for people who are already in a
 * workspace: an account nobody has let in gets nothing.
 */
export async function createDemoWorkspace(): Promise<void> {
  const { userId } = await requireCurrentWorkspace();

  const workspaceId = await db.transaction(async (tx) => {
    // The slug is unique, so a second click finds the first one's workspace.
    const slug = `demo-${userId.slice(0, 8)}`;
    const [created] = await tx
      .insert(workspaces)
      .values({ name: "Demo workspace", slug, type: "demo", ownerId: userId })
      .onConflictDoNothing()
      .returning({ id: workspaces.id });
    if (!created) throw new Error("You already have a demo workspace");
    await tx.insert(workspaceMembers).values({ workspaceId: created.id, userId, role: "owner" });
    await seedDemoWorkspace(tx, { workspaceId: created.id, userId });
    return created.id;
  });

  (await cookies()).set(CURRENT_WORKSPACE_COOKIE, workspaceId, workspaceCookie);
  revalidatePath("/", "layout");
  redirect("/");
}

/** The workspaces the caller belongs to, for the switcher. */
export async function listMyWorkspaces() {
  const user = await getSessionUser();
  if (!user) return [];

  return await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      type: workspaces.type,
    })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, user.id),
      ),
    )
    .orderBy(workspaces.createdAt);
}
