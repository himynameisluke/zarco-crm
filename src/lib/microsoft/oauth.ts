import "server-only";
import { createHash } from "node:crypto";

import { randomToken, sign, verifySignature } from "@/lib/crypto/secrets";

import { graphUrl, loginUrl, redirectUri, SCOPE, type MicrosoftApp } from "./config";

// Signing in to Microsoft on behalf of one person: the authorization code flow
// with PKCE, as a confidential client.

export type TokenSet = { accessToken: string; refreshToken: string; expiresAt: Date; scopes: string };

/** What Microsoft said when it refused a token. */
export class TokenError extends Error {
  constructor(
    /** "invalid_grant", "invalid_client", … or "unavailable" when there was no proper answer. */
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "TokenError";
  }

  /** The person has to sign in again: nothing we can send will work. */
  get needsSignIn() {
    return this.code === "invalid_grant" || this.code === "interaction_required" || this.code === "consent_required";
  }

  /** The app registration is wrong: an admin has to fix it. */
  get appIsWrong() {
    return ["invalid_client", "unauthorized_client", "invalid_request"].includes(this.code);
  }
}

/** Known AADSTS numbers, in words an admin can act on. */
const EXPLAINED: Record<string, string> = {
  "700016": "Microsoft does not know that application ID in this tenant. Check both IDs.",
  "90002": "Microsoft does not know that tenant ID. Check it on the app's Overview page.",
  "900023": "Microsoft does not know that tenant ID. Check it on the app's Overview page.",
  "7000215": "Microsoft refused the client secret. Copy its Value, not its Secret ID.",
  "7000222": "The client secret has expired. Make a new one in Entra and enter it here.",
  "50011": "The redirect address is not registered on the app. Copy it from the Connections page.",
};

async function tokenRequest(app: MicrosoftApp, fields: Record<string, string>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${loginUrl()}/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...fields }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new TokenError("unavailable", "Microsoft did not answer. Try again in a minute.");
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (response.ok && body) return body;
  const code = typeof body?.error === "string" && response.status < 500 ? body.error : "unavailable";
  const number = /AADSTS(\d+)/.exec(String(body?.error_description ?? ""))?.[1] ?? "";
  throw new TokenError(
    code === "temporarily_unavailable" ? "unavailable" : code,
    EXPLAINED[number] ?? `Microsoft refused the sign-in (${code}${number ? `, AADSTS${number}` : ""}).`,
  );
}

function tokenSet(body: Record<string, unknown>, previousRefreshToken = ""): TokenSet {
  const accessToken = String(body.access_token ?? "");
  const refreshToken = String(body.refresh_token ?? previousRefreshToken);
  if (!accessToken || !refreshToken) {
    throw new TokenError("unavailable", "Microsoft did not send a complete sign-in. Try again.");
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: new Date(Date.now() + (Number(body.expires_in) || 3600) * 1000),
    scopes: String(body.scope ?? ""),
  };
}

export async function exchangeCode(app: MicrosoftApp, code: string, verifier: string): Promise<TokenSet> {
  return tokenSet(
    await tokenRequest(app, {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri(),
      scope: SCOPE,
    }),
  );
}

export async function refreshTokens(app: MicrosoftApp, refreshToken: string): Promise<TokenSet> {
  const body = await tokenRequest(app, { grant_type: "refresh_token", refresh_token: refreshToken, scope: SCOPE });
  return tokenSet(body, refreshToken);
}

/** Asks for a token as the app itself, which proves the ids and the secret without needing any permission. */
export async function checkApp(app: MicrosoftApp): Promise<void> {
  await tokenRequest(app, {
    grant_type: "client_credentials",
    scope: `${new URL(graphUrl()).origin}/.default`,
  });
}

// --- State and PKCE ---------------------------------------------------------

export const STATE_MINUTES = 15;
/** Holds the other half of the sign-in while the person is at Microsoft. */
export const CONNECT_COOKIE = "mailbox-connect";

export type OAuthState = { userId: string; workspaceId: string; nonce: string; expires: number };

/** Round trip to Microsoft and back: who asked, for which workspace, and until when. Signed. */
export function createState(userId: string, workspaceId: string, now = Date.now()): { state: string; nonce: string } {
  const nonce = randomToken();
  const payload = Buffer.from(
    JSON.stringify({ userId, workspaceId, nonce, expires: now + STATE_MINUTES * 60_000 } satisfies OAuthState),
  ).toString("base64url");
  return { state: `${payload}.${sign("microsoft-state", payload)}`, nonce };
}

/** The contents of a state we made, or null if it was changed or is too old. */
export function readState(state: string, now = Date.now()): OAuthState | null {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  if (!verifySignature("microsoft-state", payload, signature)) return null;
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OAuthState;
  return parsed.expires > now ? parsed : null;
}

export const createVerifier = () => randomToken(48);

export function authorizeUrl(app: MicrosoftApp, args: { state: string; verifier: string; loginHint?: string }): string {
  const query = new URLSearchParams({
    client_id: app.clientId,
    response_type: "code",
    redirect_uri: redirectUri(),
    response_mode: "query",
    scope: SCOPE,
    state: args.state,
    code_challenge: createHash("sha256").update(args.verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...(args.loginHint ? { login_hint: args.loginHint } : { prompt: "select_account" }),
  });
  return `${loginUrl()}/${encodeURIComponent(app.tenantId)}/oauth2/v2.0/authorize?${query}`;
}
