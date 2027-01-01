import "server-only";

import { getSessionUser } from "@/lib/auth";
import { findPublicQuote } from "@/lib/quotes/queries";
import { isWorkspaceMember } from "@/lib/workspace/members";

/** Whether the person looking at a client's link is one of us, signed in to the CRM. */
export async function isOurOwnTeam(token: string): Promise<boolean> {
  const user = await getSessionUser();
  if (!user) return false;
  const found = await findPublicQuote(token);
  return found ? isWorkspaceMember(found.quote.workspaceId, user.id) : false;
}
