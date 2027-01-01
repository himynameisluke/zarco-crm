import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decryptSecret, encryptSecret, hasEncryptionKey, sign, verifySignature } from "./secrets";

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER = Buffer.alloc(32, 8).toString("base64");

describe("secrets", () => {
  beforeEach(() => vi.stubEnv("APP_ENCRYPTION_KEY", KEY));

  it("round-trips, and never encrypts the same way twice", () => {
    const a = encryptSecret("refresh-tøken");
    expect(decryptSecret(a)).toBe("refresh-tøken");
    expect(encryptSecret("refresh-tøken")).not.toBe(a);
    expect(decryptSecret(encryptSecret(""))).toBe("");
  });

  it("refuses changed text, a shortened tag and another key", () => {
    const stored = encryptSecret("secret");
    const [v, iv, tag, data] = stored.split(".");
    const flipped = (data[0] === "A" ? "B" : "A") + data.slice(1);
    expect(() => decryptSecret([v, iv, tag, flipped].join("."))).toThrow();
    expect(() => decryptSecret([v, iv, tag.slice(0, 6), data].join("."))).toThrow();
    expect(() => decryptSecret("plain text")).toThrow();
    vi.stubEnv("APP_ENCRYPTION_KEY", OTHER);
    expect(() => decryptSecret(stored)).toThrow();
  });

  it("signs for one purpose only", () => {
    const signature = sign("click", "https://example.com");
    expect(verifySignature("click", "https://example.com", signature)).toBe(true);
    expect(verifySignature("click", "https://example.org", signature)).toBe(false);
    expect(verifySignature("other", "https://example.com", signature)).toBe(false);
  });

  it("says when the key is missing", () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect(hasEncryptionKey()).toBe(false);
    expect(() => encryptSecret("x")).toThrow(/APP_ENCRYPTION_KEY/);
  });
});
