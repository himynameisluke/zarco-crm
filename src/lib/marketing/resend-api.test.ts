import { describe, expect, it } from "vitest";

import { domainCanSend, formatAddress, readSendReply } from "./resend-api";

const reply = (status: number, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  readSendReply({ status, body, headers: new Headers(headers) }, new Date("2027-03-01T22:30:00Z"));

describe("readSendReply", () => {
  it("keeps the id of an email that went", () => {
    expect(reply(200, { id: "abc" })).toEqual({ ok: true, providerMessageId: "abc" });
  });

  it("waits as long as it is told to when going too fast", () => {
    expect(reply(429, { name: "rate_limit_exceeded" }, { "retry-after": "3" })).toMatchObject({
      ok: false, retryable: true, blocked: "limit", retryAfterMs: 3000,
    });
    expect(reply(429)).toMatchObject({ blocked: "limit", retryAfterMs: 1000 });
  });

  it("waits for midnight UTC when the day's limit is used up", () => {
    expect(reply(429, { name: "daily_quota_exceeded" })).toMatchObject({ blocked: "limit", retryAfterMs: 90 * 60_000 });
  });

  it("stops the campaign when no email would be accepted", () => {
    expect(reply(429, { name: "monthly_quota_exceeded" })).toMatchObject({ blocked: "account" });
    expect(reply(401, { name: "missing_api_key", message: "Missing API key" })).toMatchObject({ blocked: "account" });
    expect(reply(403, { name: "validation_error", message: "The domain is not verified" })).toMatchObject({ blocked: "account" });
  });

  it("tries again after an outage, without blaming the account", () => {
    const result = reply(503);
    expect(result).toMatchObject({ ok: false, retryable: true });
    expect(result).not.toHaveProperty("blocked");
  });

  it("gives up on an email Resend will never take", () => {
    expect(reply(422, { name: "validation_error", message: "Invalid `to` field" })).toEqual({
      ok: false, error: "Invalid `to` field", retryable: false,
    });
  });

  it("reads a used idempotency key as sent, and one in use as not yet known", () => {
    expect(reply(409, { name: "invalid_idempotent_request" })).toEqual({ ok: true });
    expect(reply(409, { name: "concurrent_idempotent_requests" })).toMatchObject({ ok: false, retryable: true });
  });
});

describe("formatAddress", () => {
  it("leaves a bare address alone", () => {
    expect(formatAddress({ email: "a@b.test", name: " " })).toBe("a@b.test");
  });

  it("keeps a name inside its quotes, and on one line", () => {
    expect(formatAddress({ email: "a@b.test", name: 'Al "Ace" O\\Hara\r\nBcc: x@y.test' })).toBe(
      '"Al \\"Ace\\" O\\\\Hara Bcc: x@y.test" <a@b.test>',
    );
  });
});

describe("domainCanSend", () => {
  it("wants a domain Resend has checked", () => {
    expect(domainCanSend({ name: "a.test", status: "verified" })).toBe(true);
    expect(domainCanSend({ name: "a.test", status: "pending" })).toBe(false);
    expect(domainCanSend({ name: "a.test", status: "failed" })).toBe(false);
  });
});
