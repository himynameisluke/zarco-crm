import "server-only";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { workspaceMembers, workspaces } from "@/lib/db/schema";

/** True until somebody has created the first real workspace. */
export async function isFirstRun(): Promise<boolean> {
  const rows = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.type, "real"))
    .limit(1);
  return rows.length === 0;
}

/** Creates the first workspace with the caller as its owner. Does nothing once there is one. */
export async function createFirstWorkspace(formData: FormData): Promise<void> {
  "use server";
  const user = await requireUser();
  const name = String(formData.get("name") ?? "").trim().slice(0, 80) || "Zarco";

  await db.transaction(async (tx) => {
    // Two people setting up at once must not both become owners of a "first" workspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('first-workspace'))`);
    const [existing] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.type, "real"))
      .limit(1);
    if (existing) return;
    const [created] = await tx
      .insert(workspaces)
      .values({ name, slug: `ws-${user.id.slice(0, 8)}`, type: "real", ownerId: user.id })
      .returning({ id: workspaces.id });
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId: created.id, userId: user.id, role: "owner" });
  });

  redirect("/");
}
