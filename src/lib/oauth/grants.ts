import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt, notExists, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { oauthAccessTokens, oauthAuthorizationCodes, oauthClients } from "@/lib/db/schema";

import { OAUTH_CONSTANTS } from "./config";
import { generateToken, hashToken, verifyPkceS256 } from "./tokens";

// What happens to a connection after somebody allows it:
//
//   code -> access token (an hour) + refresh token (60 days)
//   refresh token -> a new pair, and the old refresh token is spent
//
// Everything that comes from one "Allow" shares a grant id. A spent code or
// refresh token turning up again means somebody has a copy, and nothing says
// whether it is the client or the thief who is asking, so the grant is ended.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type TokenPair = { accessToken: string; refreshToken: string; scope: string };
export type GrantResult = TokenPair | { error: "invalid_grant"; description: string };

const refuse = (description: string): GrantResult => ({ error: "invalid_grant", description });
const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000);
const isRetry = (spentAt: Date) => Date.now() - spentAt.getTime() < OAUTH_CONSTANTS.RETRY_WINDOW_SECONDS * 1000;

/**
 * Takes turns with everything else that gives out or ends a person's tokens.
 * Without it, a refresh could write a new pair just after "Disconnect" had
 * deleted the old one.
 */
export async function lockPersonTokens(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`oauth:${userId}`}, 0))`);
}

async function endGrant(tx: Tx, grantId: string): Promise<void> {
  await tx.delete(oauthAccessTokens).where(eq(oauthAccessTokens.grantId, grantId));
}

async function issuePair(
  tx: Tx,
  grant: { grantId: string; clientId: string; userId: string; workspaceId: string | null; scope: string },
): Promise<TokenPair> {
  const access = generateToken();
  const refresh = generateToken();
  const { grantId, clientId, userId, workspaceId, scope } = grant;
  const row = { grantId, clientId, userId, workspaceId, scope };
  await tx.insert(oauthAccessTokens).values([
    { ...row, kind: "access", tokenHash: access.hash, expiresAt: inSeconds(OAUTH_CONSTANTS.ACCESS_TTL_SECONDS) },
    { ...row, kind: "refresh", tokenHash: refresh.hash, expiresAt: inSeconds(OAUTH_CONSTANTS.REFRESH_TTL_SECONDS) },
  ]);
  return { accessToken: access.plaintext, refreshToken: refresh.plaintext, scope };
}

/** Stores a code for a request the person has just allowed, and returns it. */
export async function createCode(request: {
  clientId: string;
  userId: string;
  workspaceId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string | null;
}): Promise<string> {
  const code = generateToken();
  await db.insert(oauthAuthorizationCodes).values({
    ...request,
    code: code.hash,
    codeChallengeMethod: "S256",
    grantId: randomUUID(),
    expiresAt: inSeconds(OAUTH_CONSTANTS.CODE_TTL_SECONDS),
  });
  return code.plaintext;
}

export async function exchangeCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<GrantResult> {
  const isThisCode = eq(oauthAuthorizationCodes.code, hashToken(input.code));
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ userId: oauthAuthorizationCodes.userId })
      .from(oauthAuthorizationCodes)
      .where(isThisCode);
    if (!owner) return refuse("The code is not valid");
    await lockPersonTokens(tx, owner.userId);
    const [stored] = await tx.select().from(oauthAuthorizationCodes).where(isThisCode);
    if (!stored) return refuse("The code is not valid");

    const matches =
      stored.clientId === input.clientId &&
      stored.redirectUri === input.redirectUri &&
      verifyPkceS256(input.codeVerifier, stored.codeChallenge);

    if (stored.consumedAt && !(matches && isRetry(stored.consumedAt))) {
      await endGrant(tx, stored.grantId);
      return refuse("The code was already used");
    }
    if (!matches) return refuse("The code was given to a different client, address or verifier");
    if (stored.expiresAt <= new Date()) return refuse("The code has expired");

    if (!stored.consumedAt) {
      await tx.update(oauthAuthorizationCodes).set({ consumedAt: new Date() }).where(isThisCode);
      return issuePair(tx, stored);
    }
    // A retry. Give a second pair, unless the connection was ended in between.
    const [live] = await tx
      .select({ hash: oauthAccessTokens.tokenHash })
      .from(oauthAccessTokens)
      .where(eq(oauthAccessTokens.grantId, stored.grantId))
      .limit(1);
    return live ? issuePair(tx, stored) : refuse("The connection was ended");
  });
}

export async function refreshGrant(input: { refreshToken: string; clientId: string }): Promise<GrantResult> {
  const tokenHash = hashToken(input.refreshToken);
  const isThisToken = and(eq(oauthAccessTokens.tokenHash, tokenHash), eq(oauthAccessTokens.kind, "refresh"));
  return db.transaction(async (tx) => {
    const [owner] = await tx.select({ userId: oauthAccessTokens.userId }).from(oauthAccessTokens).where(isThisToken);
    if (!owner) return refuse("The refresh token is not valid");
    await lockPersonTokens(tx, owner.userId);
    const [stored] = await tx.select().from(oauthAccessTokens).where(isThisToken);
    if (!stored || stored.clientId !== input.clientId) return refuse("The refresh token is not valid");
    if (stored.expiresAt <= new Date()) return refuse("The refresh token has expired");
    if (stored.revokedAt && !isRetry(stored.revokedAt)) {
      await endGrant(tx, stored.grantId);
      return refuse("The refresh token was already used");
    }
    if (!stored.revokedAt) {
      const now = new Date();
      await tx
        .update(oauthAccessTokens)
        .set({ revokedAt: now, lastUsedAt: now })
        .where(eq(oauthAccessTokens.tokenHash, tokenHash));
    }
    return issuePair(tx, stored);
  });
}

/** RFC 7009. Ends the whole connection, whichever of its tokens is sent. */
export async function revokeByToken(token: string, clientId: string | null): Promise<void> {
  await db.transaction(async (tx) => {
    const [stored] = await tx
      .select()
      .from(oauthAccessTokens)
      .where(eq(oauthAccessTokens.tokenHash, hashToken(token)));
    if (!stored || (clientId && stored.clientId !== clientId)) return;
    await lockPersonTokens(tx, stored.userId);
    await endGrant(tx, stored.grantId);
  });
}

/**
 * Clears out what can never be used again. Spent refresh tokens stay until
 * they would have expired, because that is how a replay is recognised, and
 * used codes stay as the record that a client was once allowed in. A client
 * that registered a day ago and that nobody has ever allowed in goes too.
 */
export async function deleteStaleOAuth(): Promise<number> {
  const dayAgo = inSeconds(-24 * 60 * 60);
  const codes = await db
    .delete(oauthAuthorizationCodes)
    .where(and(isNull(oauthAuthorizationCodes.consumedAt), lt(oauthAuthorizationCodes.expiresAt, dayAgo)))
    .returning({ code: oauthAuthorizationCodes.code });
  const tokens = await db
    .delete(oauthAccessTokens)
    .where(lt(oauthAccessTokens.expiresAt, dayAgo))
    .returning({ hash: oauthAccessTokens.tokenHash });
  const allowedIn = db
    .select({ one: sql`1` })
    .from(oauthAuthorizationCodes)
    .where(eq(oauthAuthorizationCodes.clientId, oauthClients.id));
  const connected = db
    .select({ one: sql`1` })
    .from(oauthAccessTokens)
    .where(eq(oauthAccessTokens.clientId, oauthClients.id));
  const clients = await db
    .delete(oauthClients)
    .where(and(lt(oauthClients.registeredAt, dayAgo), notExists(allowedIn), notExists(connected)))
    .returning({ id: oauthClients.id });
  return codes.length + tokens.length + clients.length;
}
