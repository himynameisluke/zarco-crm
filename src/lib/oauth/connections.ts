import "server-only";
import { and, countDistinct, desc, eq, gt, isNull, max, min, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  authUsers,
  oauthAccessTokens,
  oauthAuthorizationCodes,
  oauthClients,
  workspaceMembers,
} from "@/lib/db/schema";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

import { OAUTH_CONSTANTS } from "./config";
import { lockPersonTokens } from "./grants";
import { redirectTarget } from "./redirect-uri";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type Connection = {
  clientId: string;
  clientName: string;
  userId: string;
  userName: string;
  /** Where the person was sent back to when they allowed it. */
  sentBackTo: string;
  connectedAt: Date;
  lastUsedAt: Date | null;
};

/** Tokens from before workspaces were recorded work in the person's first one, so they count here too. */
const inWorkspace = (workspaceId: string) =>
  or(eq(oauthAccessTokens.workspaceId, workspaceId), isNull(oauthAccessTokens.workspaceId));

/** The assistants that can get in now, one line per person and client. Leave out `userId` for everybody's. */
export async function getConnections(workspaceId: string, userId?: string): Promise<Connection[]> {
  const oldest = new Date(Date.now() - OAUTH_CONSTANTS.ACCESS_MAX_AGE_SECONDS * 1000);
  const works = sql`${oauthAccessTokens.revokedAt} is null and ${oauthAccessTokens.expiresAt} > now()
    and (${oauthAccessTokens.kind} = 'refresh' or ${gt(oauthAccessTokens.createdAt, oldest)})`;
  const rows = await db
    .select({
      clientId: oauthClients.id,
      clientName: oauthClients.clientName,
      redirectUris: oauthClients.redirectUris,
      userId: oauthAccessTokens.userId,
      email: authUsers.email,
      connectedAt: min(oauthAccessTokens.createdAt),
      lastUsedAt: max(oauthAccessTokens.lastUsedAt),
      redirectUri: sql<string | null>`(
        select c.redirect_uri from ${oauthAuthorizationCodes} c
        where c.client_id = ${oauthClients.id} and c.user_id = ${oauthAccessTokens.userId} and c.consumed_at is not null
        order by c.created_at desc limit 1)`,
    })
    .from(oauthAccessTokens)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthAccessTokens.clientId))
    .innerJoin(authUsers, eq(authUsers.id, oauthAccessTokens.userId))
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.userId, oauthAccessTokens.userId), eq(workspaceMembers.workspaceId, workspaceId)),
    )
    .where(and(inWorkspace(workspaceId), userId ? eq(oauthAccessTokens.userId, userId) : undefined))
    .groupBy(oauthClients.id, oauthAccessTokens.userId, authUsers.email)
    .having(gt(sql`count(*) filter (where ${works})`, 0))
    .orderBy(desc(max(oauthAccessTokens.lastUsedAt)));
  return rows.map(({ redirectUris, redirectUri, email, connectedAt, ...row }) => {
    const target = redirectTarget(redirectUri ?? redirectUris[0] ?? "");
    return {
      ...row,
      userName: displayNameFromEmail(email),
      sentBackTo: target.isThisComputer ? "A program on their own computer" : target.host,
      connectedAt: connectedAt ?? new Date(),
    };
  });
}

/** Ends a person's connections, and any they have just allowed. Returns how many there were. */
async function end(
  tx: Tx,
  userId: string,
  tokens: SQL | undefined,
  codes: SQL | undefined,
): Promise<number> {
  await lockPersonTokens(tx, userId);
  const [{ n }] = await tx
    .select({ n: countDistinct(oauthAccessTokens.clientId) })
    .from(oauthAccessTokens)
    .where(and(eq(oauthAccessTokens.userId, userId), tokens));
  await tx.delete(oauthAccessTokens).where(and(eq(oauthAccessTokens.userId, userId), tokens));
  await tx
    .delete(oauthAuthorizationCodes)
    .where(and(eq(oauthAuthorizationCodes.userId, userId), isNull(oauthAuthorizationCodes.consumedAt), codes));
  return n;
}

/** One person's connection through one client. */
export function disconnectClient(tx: Tx, args: { workspaceId: string; userId: string; clientId: string }) {
  return end(
    tx,
    args.userId,
    and(inWorkspace(args.workspaceId), eq(oauthAccessTokens.clientId, args.clientId)),
    and(
      eq(oauthAuthorizationCodes.workspaceId, args.workspaceId),
      eq(oauthAuthorizationCodes.clientId, args.clientId),
    ),
  );
}

/** All of a person's connections: to one workspace, or everywhere. */
export function disconnectPerson(tx: Tx, { workspaceId, userId }: { workspaceId?: string; userId: string }) {
  return end(
    tx,
    userId,
    workspaceId ? inWorkspace(workspaceId) : undefined,
    workspaceId ? eq(oauthAuthorizationCodes.workspaceId, workspaceId) : undefined,
  );
}
