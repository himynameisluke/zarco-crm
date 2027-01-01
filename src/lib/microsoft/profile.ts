import "server-only";

import { graphUrl } from "./config";
import { GraphError } from "./graph";

/**
 * Who has just signed in, and proof that they have a mailbox we can read.
 * Takes a bare token because nothing is saved yet.
 */
export async function readProfile(accessToken: string): Promise<{ email: string; displayName: string | null }> {
  const me = await get("/me?$select=mail,userPrincipalName,displayName", accessToken);
  await get("/me/mailFolders/inbox?$select=id", accessToken);
  const email = String(me.mail || me.userPrincipalName || "");
  if (!email.includes("@")) throw new GraphError(404, "noAddress", "That Microsoft account has no email address.");
  return { email, displayName: typeof me.displayName === "string" && me.displayName ? me.displayName : null };
}

async function get(path: string, accessToken: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${graphUrl()}${path}`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new GraphError(0, "noAnswer", "Microsoft did not answer.");
  }
  if (!response.ok) throw new GraphError(response.status, "profile", "Microsoft did not let us read the mailbox.");
  return response.json();
}
