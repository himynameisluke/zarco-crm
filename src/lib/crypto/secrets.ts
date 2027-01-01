import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

// Everything secret hangs off one environment variable, APP_ENCRYPTION_KEY:
// 32 random bytes, base64 (`openssl rand -base64 32`). Separate keys are
// derived from it for encrypting and for signing. Lose it and every connected
// mailbox and integration has to be connected again; nothing else is lost.

function derive(purpose: string): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  const master = raw ? Buffer.from(raw, "base64") : null;
  if (!master || master.length < 32) {
    throw new Error(
      "APP_ENCRYPTION_KEY is missing or too short. Generate one with: openssl rand -base64 32",
    );
  }
  return Buffer.from(hkdfSync("sha256", master, "zarco-crm", purpose, 32));
}

/** False until APP_ENCRYPTION_KEY is set, so settings pages can say what is missing. */
export function hasEncryptionKey(): boolean {
  return Buffer.from(process.env.APP_ENCRYPTION_KEY ?? "", "base64").length >= 32;
}

/** AES-256-GCM. The result is text, safe to store: v1.<iv>.<tag>.<ciphertext>. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive("encrypt"), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/** Throws if the text was changed or was encrypted under another key. */
export function decryptSecret(stored: string): string {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) {
    throw new Error("Not an encrypted value");
  }
  const decipher = createDecipheriv("aes-256-gcm", derive("encrypt"), Buffer.from(iv, "base64url"), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** A short signature for a value we hand out and want back unchanged, such as a link target. */
export function sign(purpose: string, value: string): string {
  return createHmac("sha256", derive(`sign:${purpose}`)).update(value).digest("base64url").slice(0, 32);
}

export function verifySignature(purpose: string, value: string, signature: string): boolean {
  return safeEqual(sign(purpose, value), signature);
}

/** Compares two strings without giving away, through timing, how much of them matched. */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** An unguessable token for a URL. Store sha256(token), not the token, when it grants access. */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
