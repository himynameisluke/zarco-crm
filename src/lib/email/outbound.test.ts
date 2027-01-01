import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));

import type { MergeData } from "./merge";
import { buildSendRow } from "./outbound";

beforeEach(() => {
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("APP_URL", "https://crm.example");
});

const bodyOf = (bodyHtml: string, merge: MergeData) =>
  buildSendRow({
    workspaceId: "w", kind: "direct", toEmail: "jo@example.com", subject: "Hi", bodyHtml, merge, trackOpens: false, trackClicks: false,
  }).bodyHtml;

describe("the body of an email", () => {
  it("has its merge fields filled in", () => {
    expect(bodyOf("<p>Hi {{first_name|there}} at {{company}}</p>", { first_name: "Jo", company: "Bell & Sons" })).toBe(
      "<p>Hi Jo at Bell &amp; Sons</p>",
    );
    expect(bodyOf("<p>Hi {{first_name|there}}</p>", {})).toBe("<p>Hi there</p>");
  });

  it("shows a value as text, markup and all", () => {
    expect(bodyOf("<p>{{company}}</p>", { company: "<img src=x onerror=alert(1)>" })).toBe(
      "<p>&lt;img src=x onerror=alert(1)&gt;</p>",
    );
  });

  it("only links to places an email may link to, once its fields are filled in", () => {
    expect(bodyOf('<a href="{{company}}">Site</a>', { company: "javascript:alert(1)" })).toBe("<a>Site</a>");
    expect(bodyOf('<a href="{{company}}">Site</a>', { company: "https://example.com/" })).toBe(
      '<a href="https://example.com/">Site</a>',
    );
  });

  it("keeps what is in an attribute there, fallbacks included", () => {
    const html = bodyOf(`<a href="https://example.com/" title="{{first_name|&quot;><img src=x onerror=alert(1)>}}">Site</a>`, {});
    expect(html).not.toMatch(/<img/);
    expect(bodyOf('<a href="https://example.com/" title="{{first_name}}">Site</a>', { first_name: '"><script>x</script>' })).not.toMatch(
      /<script/,
    );
  });
});
