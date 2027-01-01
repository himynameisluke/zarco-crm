import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { isOurResource } from "./config";
import { allowedWebHosts, isAllowedRedirectUri, isRegisteredRedirectUri, redirectTarget } from "./redirect-uri";
import { verifyPkceS256 } from "./tokens";

describe("isAllowedRedirectUri", () => {
  const ok = (uri: string, extra = "") => isAllowedRedirectUri(uri, allowedWebHosts(extra));

  it("takes the assistants we know and the person's own computer", () => {
    expect(ok("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(ok("https://claude.com/api/mcp/auth_callback")).toBe(true);
    expect(ok("http://localhost:54545/callback")).toBe(true);
    expect(ok("http://127.0.0.1/callback")).toBe(true);
  });

  it.each([
    "https://evil.example/callback",
    "https://claude.ai.evil.example/callback",
    "https://evil.example/claude.ai",
    "https://notclaude.ai/callback",
    "https://claude.ai@evil.example/callback",
    "https://user:password@claude.ai/callback",
    "http://claude.ai/callback",
    "https://claude.ai:8443/callback",
    "https://claude.ai/callback#fragment",
    "http://localhost.evil.example/callback",
    "http://user@localhost/callback",
    "https://localhost/callback",
    "javascript:alert(1)",
    "data:text/html,hi",
    "claude.ai/callback",
    "",
    `https://claude.ai/${"a".repeat(600)}`,
  ])("refuses %s", (uri) => {
    expect(ok(uri)).toBe(false);
  });

  it("takes more hosts from the environment, exactly as named", () => {
    expect(ok("https://tools.example/cb", " Tools.example , other.example,")).toBe(true);
    expect(ok("https://sub.tools.example/cb", "tools.example")).toBe(false);
    expect(ok("https://evil.example/cb", " , ")).toBe(false);
  });
});

describe("isRegisteredRedirectUri", () => {
  it("wants the same address, and lets only a local program change its port", () => {
    const registered = ["http://localhost:1000/callback", "https://claude.ai/callback"];
    expect(isRegisteredRedirectUri("https://claude.ai/callback", registered)).toBe(true);
    expect(isRegisteredRedirectUri("http://localhost:2000/callback", registered)).toBe(true);
    expect(isRegisteredRedirectUri("http://localhost:2000/other", registered)).toBe(false);
    expect(isRegisteredRedirectUri("http://127.0.0.1:1000/callback", registered)).toBe(false);
    expect(isRegisteredRedirectUri("https://claude.ai/callback?next=x", registered)).toBe(false);
    expect(isRegisteredRedirectUri("http://localhost:2000/callback", ["https://claude.ai/callback"])).toBe(false);
  });
});

describe("redirectTarget", () => {
  it("names the host the code really goes to", () => {
    expect(redirectTarget("https://claude.ai@evil.example/x").host).toBe("evil.example");
    expect(redirectTarget("http://localhost:3000/x")).toEqual({ host: "localhost:3000", isThisComputer: true });
  });
});

describe("isOurResource", () => {
  const base = "https://crm.example";
  it("takes our MCP address, our origin, or nothing", () => {
    for (const r of [null, undefined, "", base, `${base}/`, `${base}/mcp`, `${base}/mcp/`]) {
      expect(isOurResource(r, base)).toBe(true);
    }
  });
  it("refuses a token meant for somewhere else", () => {
    for (const r of ["https://other.example/mcp", `${base}/other`, "http://crm.example/mcp", "mcp", `${base}/mcp?x=1`]) {
      expect(isOurResource(r, base)).toBe(false);
    }
  });
});

describe("verifyPkceS256", () => {
  it("only takes the verifier the challenge was made from", () => {
    const verifier = "a".repeat(43);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256("b".repeat(43), challenge)).toBe(false);
    expect(verifyPkceS256(verifier, "")).toBe(false);
    expect(verifyPkceS256(verifier, challenge.slice(0, 10))).toBe(false);
  });
});
