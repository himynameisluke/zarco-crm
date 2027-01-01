import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { mergeHtml, mergeSubject, unknownMergeFields } from "./merge";
import { htmlToText, sanitizeIncoming, sanitizeOutgoing } from "./sanitize";
import { clickUrl, isValidClick, looksAutomated, trackLinks } from "./tracking";

beforeEach(() => {
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("APP_URL", "https://crm.example");
});

describe("merge fields", () => {
  it("fills, falls back and escapes", () => {
    expect(mergeHtml("<p>Hi {{first_name|there}}</p>", { first_name: "<b>Jo</b>" })).toBe(
      "<p>Hi &lt;b&gt;Jo&lt;/b&gt;</p>",
    );
    expect(mergeHtml("Hi {{ first_name | there }}", { first_name: " " })).toBe("Hi there");
    expect(mergeHtml("{{company|Smith &amp; Co}}", {})).toBe("Smith &amp; Co");
    expect(mergeHtml("Hi {{first_name}}!", {})).toBe("Hi !");
  });

  it("does not expand a field that came from a contact's name", () => {
    expect(mergeHtml("{{first_name}}", { first_name: "{{company}}", company: "X" })).toBe("{{company}}");
  });

  it("keeps a subject to one line", () => {
    expect(mergeSubject("Hello {{first_name}}", { first_name: "Jo\r\nBcc: a@b.c" })).toBe("Hello Jo Bcc: a@b.c");
  });

  it("finds typos", () => {
    expect(unknownMergeFields("{{firstname}} {{company}} {{firstName}}", "{{firstname}} {{nmae|x}}")).toEqual(["firstname", "nmae"]);
  });
});

describe("sanitising", () => {
  it("removes anything that can run or phone home", () => {
    const { html, blockedImages } = sanitizeIncoming(
      `<script>x()</script><p onclick="x()">Hi</p><a href="javascript:x()">a</a><img src="https://t.example/p.gif" alt="Logo"><form action="/x"><input></form><style>p{}</style><iframe src="/"></iframe><p style="background-image:url(https://t.example/b.png);color:red">c</p>`,
    );
    expect(html).not.toMatch(/script|onclick|javascript|t\.example|<form|<input|<style|<iframe|url\(/i);
    expect(html).toContain("color:red");
    expect(blockedImages).toBe(1);
  });

  it("opens links in a new window without telling them where they came from", () => {
    expect(sanitizeIncoming('<a href="https://a.example">x</a>').html).toContain('rel="noopener noreferrer nofollow"');
  });

  it("keeps what the editor writes", () => {
    const html = '<p>Hi <strong>you</strong></p><ul><li>one</li></ul><p><a href="https://a.example">x</a></p>';
    expect(sanitizeOutgoing(html)).toBe(html);
    expect(htmlToText(html)).toContain("one");
  });
  it("leaves a button its looks", () => {
    const style = "display:inline-block;padding:11px 18px;border-radius:10px;background-color:#ffc72e;color:#2b1b0e;font-weight:600;text-decoration:none";
    expect(sanitizeOutgoing(`<a href="https://a.example" style="${style}">View</a>`)).toContain(`style="${style}"`);
    expect(sanitizeOutgoing('<p style="display:none;position:fixed">x</p>')).toBe("<p>x</p>");
  });
});

describe("click tracking", () => {
  const token = "a".repeat(32);

  it("only redirects where we signed", () => {
    const url = new URL(clickUrl(token, "https://a.example/?x=1&y=2"));
    const target = url.searchParams.get("u") as string;
    const signature = url.searchParams.get("s") as string;
    expect(target).toBe("https://a.example/?x=1&y=2");
    expect(isValidClick(token, target, signature)).toBe(true);
    expect(isValidClick(token, "https://evil.example", signature)).toBe(false);
    expect(isValidClick("b".repeat(32), target, signature)).toBe(false);
  });

  it("rewrites web links and leaves the rest", () => {
    const html = trackLinks('<a class="b" href="https://a.example/?x=1&amp;y=2">a</a> <a href="mailto:a@b.c">m</a>', token);
    expect(html).toContain(`href="https://crm.example/t/c/${token}?u=https%3A%2F%2Fa.example%2F%3Fx%3D1%26y%3D2&amp;s=`);
    expect(html).toContain('href="mailto:a@b.c"');
  });

  it("does not count scanners", () => {
    const sent = new Date("2027-01-01T10:00:00Z");
    const later = new Date("2027-01-01T11:00:00Z");
    expect(looksAutomated("Mozilla/5.0 (Windows NT 10.0)", sent, later)).toBe(false);
    expect(looksAutomated("Mozilla/5.0 (Windows NT 10.0)", sent, new Date(sent.getTime() + 2000))).toBe(true);
    expect(looksAutomated("Barracuda Sentinel", sent, later)).toBe(true);
    expect(looksAutomated(null, sent, later)).toBe(true);
    const outlook = "Mozilla/4.0 (compatible; ms-office; MSOffice 16)";
    expect(looksAutomated(outlook, sent, later, "open")).toBe(false);
    expect(looksAutomated(outlook, sent, later, "click")).toBe(true);
  });
});
