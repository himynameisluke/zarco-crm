import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { oauthAccessTokens } from "@/lib/db/schema";

import { OAUTH_CONSTANTS } from "./config";
import { hashToken } from "./tokens";

export type VerifiedToken = {
  userId: string;
  clientId: string;
  scope: string;
  /** The workspace it was allowed into. Null on tokens from before that was recorded. */
  workspaceId: string | null;
  expiresAt: Date;
};

/** Who an access token belongs to, or null if it does not work. Notes when it was last used. */
export async function verifyAccessToken(token: string): Promise<VerifiedToken | null> {
  const now = new Date();
  const oldest = new Date(now.getTime() - OAUTH_CONSTANTS.ACCESS_MAX_AGE_SECONDS * 1000);
  const [row] = await db
    .update(oauthAccessTokens)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(oauthAccessTokens.tokenHash, hashToken(token)),
        eq(oauthAccessTokens.kind, "access"),
        isNull(oauthAccessTokens.revokedAt),
        gt(oauthAccessTokens.expiresAt, now),
        gt(oauthAccessTokens.createdAt, oldest),
      ),
    )
    .returning({
      userId: oauthAccessTokens.userId,
      clientId: oauthAccessTokens.clientId,
      scope: oauthAccessTokens.scope,
      workspaceId: oauthAccessTokens.workspaceId,
      expiresAt: oauthAccessTokens.expiresAt,
    });
  return row ?? null;
}
