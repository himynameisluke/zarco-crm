import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isSignedBy } from "./webhook-signature";

const secret = `whsec_${Buffer.from("a secret of some length").toString("base64")}`;
const now = new Date("2027-01-05T10:00:00Z");
const seconds = (offset = 0) => String(Math.floor(now.getTime() / 1000) + offset);

function signed(body: string, { id = "msg_1", timestamp = seconds(), key = secret } = {}) {
  const bytes = Buffer.from(key.replace("whsec_", ""), "base64");
  const signature = `v1,${createHmac("sha256", bytes).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
  return { id, timestamp, signature, body };
}

describe("webhook signatures", () => {
  it("accepts the published example", () => {
    // From Svix's own documentation of the scheme.
    const example = {
      id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
      timestamp: "1614265330",
      signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
      body: '{"test": 2432232314}',
    };
    expect(isSignedBy("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", example, new Date(1614265330_000))).toBe(true);
  });

  it("accepts any one of several signatures", () => {
    const request = signed("{}");
    const signature = `v1,AAAA v2,zzzz ${request.signature}`;
    expect(isSignedBy(secret, { ...request, signature }, now)).toBe(true);
  });

  it("refuses a changed body, id or time, and another secret", () => {
    const request = signed('{"a":1}');
    expect(isSignedBy(secret, request, now)).toBe(true);
    expect(isSignedBy(secret, { ...request, body: '{"a":2}' }, now)).toBe(false);
    expect(isSignedBy(secret, { ...request, id: "msg_2" }, now)).toBe(false);
    expect(isSignedBy(secret, { ...request, timestamp: seconds(1) }, now)).toBe(false);
    expect(isSignedBy(secret, signed('{"a":1}', { key: "whsec_b3RoZXI=" }), now)).toBe(false);
  });

  it("refuses one that is more than five minutes old or early", () => {
    expect(isSignedBy(secret, signed("{}", { timestamp: seconds(-299) }), now)).toBe(true);
    expect(isSignedBy(secret, signed("{}", { timestamp: seconds(-301) }), now)).toBe(false);
    expect(isSignedBy(secret, signed("{}", { timestamp: seconds(301) }), now)).toBe(false);
  });

  it("refuses what is missing or malformed", () => {
    const request = signed("{}");
    expect(isSignedBy(secret, { ...request, id: null }, now)).toBe(false);
    expect(isSignedBy(secret, { ...request, signature: "" }, now)).toBe(false);
    expect(isSignedBy(secret, { ...request, timestamp: "soon" }, now)).toBe(false);
    expect(isSignedBy("", signed("{}", { key: "" }), now)).toBe(false);
    expect(isSignedBy(secret, { ...request, signature: request.signature.slice(3) }, now)).toBe(false);
  });
});
