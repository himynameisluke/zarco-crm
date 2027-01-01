import { createHmac } from "node:crypto";

import { safeEqual } from "@/lib/crypto/secrets";

// Resend signs its webhooks the way Svix does
// (https://docs.svix.com/receiving/verifying-payloads/how-manual).

const TOLERANCE_SECONDS = 5 * 60;

export type SignedRequest = {
  id: string | null;
  timestamp: string | null;
  /** "v1,<base64>", several separated by spaces while a secret is being changed. */
  signature: string | null;
  /** Exactly as received: the signature covers every byte. */
  body: string;
};

/** True if the request came from someone who knows the secret, within the last five minutes. */
export function isSignedBy(secret: string, request: SignedRequest, now: Date = new Date()): boolean {
  const { id, timestamp, signature, body } = request;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  // An old request replayed later has a good signature, so its age matters too.
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return signature
    .split(" ")
    .some((entry) => entry.startsWith("v1,") && safeEqual(entry.slice(3), expected));
}
