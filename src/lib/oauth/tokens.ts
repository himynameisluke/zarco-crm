import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * A new code or token: the text to hand out once, and the hash to store. The
 * text itself is never stored, so a copy of the database lets nobody in.
 */
export function generateToken(): { plaintext: string; hash: string } {
  const plaintext = randomBytes(32).toString("base64url");
  return { plaintext, hash: hashToken(plaintext) };
}

export function hashToken(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

/**
 * PKCE (RFC 7636, 4.6): the challenge sent to /oauth/authorize must be the
 * hash of the verifier sent to /oauth/token.
 */
export function verifyPkceS256(verifier: string, storedChallenge: string): boolean {
  const computed = createHash("sha256").update(verifier).digest();
  const stored = Buffer.from(storedChallenge, "base64url");
  return computed.length === stored.length && timingSafeEqual(computed, stored);
}
