import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { mailboxes } from "@/lib/db/schema";
import { getIntegration, setIntegrationStatus } from "@/lib/integrations/store";
import { notify } from "@/lib/notifications/notify";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { getMicrosoftApp } from "./config";
import { refreshTokens, TokenError, type TokenSet } from "./oauth";

/** The mailbox cannot be used until somebody does something. The message says what. */
export class MailboxUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailboxUnavailable";
  }
}

export const RECONNECT = "Microsoft needs you to sign in again. Reconnect the mailbox in Settings, Connections.";

export const packTokens = (tokens: Pick<TokenSet, "accessToken" | "refreshToken">) =>
  encryptSecret(JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }));

function unpackTokens(stored: string): { accessToken: string; refreshToken: string } | null {
  try {
    return JSON.parse(decryptSecret(stored));
  } catch {
    return null;
  }
}

const EARLY = 3 * 60_000;

type Mailbox = typeof mailboxes.$inferSelect;

/** The saved token if it will last a few minutes yet, and is not one Microsoft has just refused. */
function usableToken(box: Mailbox | undefined, rejected?: string): string | null {
  if (!box || box.status === "disconnected") throw new MailboxUnavailable("That mailbox is not connected.");
  if (box.status === "needs_reconnect") throw new MailboxUnavailable(RECONNECT);
  if (box.tokenExpiresAt.getTime() - Date.now() < EARLY) return null;
  const token = unpackTokens(box.tokensEnc)?.accessToken;
  return token && token !== rejected ? token : null;
}

/**
 * An access token for a mailbox, refreshed if it is about to run out. Refreshing
 * holds a lock on the mailbox's row, so two requests that both find it expired
 * make one call between them: the second waits, then finds the new token already
 * saved. That matters because a refresh token may only work once.
 *
 * `rejected` is a token Microsoft has just refused, to be replaced whatever its
 * expiry says.
 */
export async function getAccessToken(mailboxId: string, rejected?: string): Promise<string> {
  const [current] = await db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId));
  const usable = usableToken(current, rejected);
  if (usable) return usable;

  // Read before taking the lock: inside it, only the one connection is used.
  const app = await getMicrosoftApp(current.workspaceId);
  if (!app) throw new MailboxUnavailable("Microsoft 365 is not set up. An admin can do it in Settings, Connections.");

  const outcome = await db.transaction(async (tx) => {
    const [box] = await tx.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).for("update");
    const meanwhile = usableToken(box, rejected);
    if (meanwhile) return meanwhile;
    try {
      const saved = unpackTokens(box.tokensEnc);
      if (!saved) throw new TokenError("invalid_grant", "The saved sign-in cannot be read.");
      const fresh = await refreshTokens(app, saved.refreshToken);
      await tx
        .update(mailboxes)
        .set({ tokensEnc: packTokens(fresh), tokenExpiresAt: fresh.expiresAt })
        .where(eq(mailboxes.id, mailboxId));
      return fresh.accessToken;
    } catch (error) {
      // Returned, not thrown, so that the lock is let go before anything else happens.
      if (error instanceof TokenError) return error;
      throw error;
    }
  });
  if (typeof outcome === "string") return outcome;

  if (outcome.needsSignIn) {
    await markNeedsReconnect(mailboxId);
    throw new MailboxUnavailable(RECONNECT);
  }
  if (outcome.appIsWrong) await tellAdmins(current.workspaceId, outcome.message);
  throw outcome;
}

/** Marks a mailbox as needing a new sign-in, and tells its owner. Once: a mailbox already marked is left alone. */
export async function markNeedsReconnect(mailboxId: string): Promise<void> {
  const [box] = await db
    .update(mailboxes)
    .set({ status: "needs_reconnect", lastError: RECONNECT, updatedAt: new Date() })
    .where(and(eq(mailboxes.id, mailboxId), inArray(mailboxes.status, ["active", "paused"])))
    .returning();
  if (box) await tellOwner(box);
}

async function tellOwner(box: Mailbox) {
  await notify({
    workspaceId: box.workspaceId,
    userIds: [box.userId],
    kind: "sync_problem",
    title: "Your mailbox has stopped syncing",
    body: `Microsoft needs you to sign in to ${box.email} again.`,
    href: "/settings/integrations",
    // Once for each time it breaks: tokenExpiresAt moves on with every reconnect.
    dedupeKey: `mailbox-reconnect:${box.id}:${box.tokenExpiresAt.toISOString()}`,
  });
}

async function tellAdmins(workspaceId: string, message: string) {
  const [integration, members] = await Promise.all([
    getIntegration(workspaceId, "microsoft"),
    getWorkspaceMembers(workspaceId),
  ]);
  if (!integration) return;
  await setIntegrationStatus(workspaceId, "microsoft", "error", message);
  await notify({
    workspaceId,
    userIds: members.filter((m) => m.role !== "member").map((m) => m.id),
    kind: "sync_problem",
    title: "Email has stopped syncing for everyone",
    body: message,
    href: "/settings/integrations",
    dedupeKey: `microsoft-app:${integration.id}:${message}`.slice(0, 200),
  });
}
