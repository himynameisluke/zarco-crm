import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "./csp";

const policy = (path = "/", over = {}) =>
  contentSecurityPolicy({ nonce: "abc", path, isDevelopment: false, isHttps: true, ...over });

describe("contentSecurityPolicy", () => {
  it("runs only scripts with this request's nonce", () => {
    const scripts = policy().match(/script-src ([^;]*)/)?.[1];
    expect(scripts).toBe("'self' 'nonce-abc' 'strict-dynamic'");
    expect(policy("/", { isDevelopment: true })).toContain("'unsafe-eval'");
  });

  it("lets nobody put a page in a frame", () => {
    expect(policy()).toContain("frame-ancestors 'none'");
  });

  it("lets forms leave the site only from the page that approves an assistant", () => {
    expect(policy("/settings/team")).toContain("form-action 'self';");
    expect(policy("/oauth/authorize")).toContain("form-action 'self' https://claude.ai https://claude.com");
  });

  it("does not ask for https on a plain http address", () => {
    expect(policy()).toContain("upgrade-insecure-requests");
    expect(policy("/", { isHttps: false })).not.toContain("upgrade-insecure-requests");
  });
});
