import "server-only";
import { eq, inArray } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";

/**
 * SQL for a row that belongs to a real workspace. The people in a demo are
 * made up, so a demo is connected to nothing, sends nothing and has one member.
 */
export const ofRealWorkspace = (workspaceId: AnyPgColumn) =>
  inArray(workspaceId, db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.type, "real")));
