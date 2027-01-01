import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { readableMessage, splitQuoted, stripTracking } from "./message-view";
import { clickUrl, openPixelUrl } from "./tracking";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
});

const token = "abcdefghijklmnopqrstuvwx";

describe("stripTracking", () => {
  it("removes our pixel and points links where they really go", () => {
    const target = "https://acme.com/a?b=1&c=2";
    const html = `<p><a href="${clickUrl(token, target).replaceAll("&", "&amp;")}">x</a><img src="${openPixelUrl(token)}"><img src="https://a.com/b.png"></p>`;
    const out = stripTracking(html);
    expect(out).not.toContain("/t/");
    expect(out).toContain('href="https://acme.com/a?b=1&amp;c=2"');
    expect(out).toContain("https://a.com/b.png");
  });
});

describe("splitQuoted", () => {
  it.each([
    ["Outlook on the web", '<div>Yes please</div><hr><div id="divRplyFwdMsg"><b>From:</b> Alex</div><div>Earlier</div>'],
    ["Gmail", '<div dir="ltr">Yes please</div><br><div class="gmail_quote"><div class="gmail_attr">On Mon, Alex wrote:<br></div><blockquote>Earlier</blockquote></div>'],
    ["Apple Mail", '<div>Yes please<br></div><div><blockquote type="cite"><div>On 4 Jan 2027, at 10:00, Alex &lt;a@b.c&gt; wrote:</div>Earlier</blockquote></div>'],
    ["desktop Outlook", '<div class="WordSection1"><p>Yes please</p><div><div style="border-top:solid"><p><b>From:</b> Alex <br><b>Sent:</b> Monday<br><b>To:</b> Jo<br><b>Subject:</b> Hi</p></div></div><p>Earlier</p></div>'],
    ["plain words", "<p>Yes please</p><p>-----Original Message-----</p><p>Earlier</p>"],
  ])("%s", (_, html) => {
    const { body, quoted } = splitQuoted(html);
    expect(body).toContain("Yes please");
    expect(body).not.toContain("Earlier");
    expect(body).not.toContain("Alex");
    expect(quoted).toContain("Earlier");
  });
  it("leaves an email with no history alone", () => {
    expect(splitQuoted("<p>On Monday I wrote: nothing</p>")).toEqual({ body: "<p>On Monday I wrote: nothing</p>", quoted: null });
  });
  it("shows a forward with no comment, and an answer written underneath, in full", () => {
    expect(splitQuoted('<div class="gmail_quote">Earlier</div>').quoted).toBeNull();
    const under = '<div class="moz-cite-prefix">On Monday, Alex wrote:</div><blockquote type="cite">Earlier</blockquote><p>My answer</p>';
    expect(splitQuoted(under)).toEqual({ body: under, quoted: null });
  });
});

describe("readableMessage", () => {
  it("blocks scripts and remote pictures, and counts the pictures", () => {
    const html = '<p onclick="x()">Hi<script>alert(1)</script><img src="https://spy.example/p.gif"><a href="javascript:alert(1)">y</a></p>';
    const out = readableMessage({ bodyHtml: html, bodyText: null });
    expect(out.blockedImages).toBe(1);
    expect(out.body).not.toMatch(/script|onclick|spy/);
    expect(readableMessage({ bodyHtml: html, bodyText: null }, { images: true }).body).toContain("https://spy.example/p.gif");
  });
  it("shows pictures that came with the message", () => {
    const inlineImages = new Map([["logo@x", "data:image/png;base64,AAAA"]]);
    expect(readableMessage({ bodyHtml: '<img src="cid:Logo@x">', bodyText: null }, { inlineImages }).body).toContain("data:image/png;base64,AAAA");
  });
  it("keeps the lines of a plain text email and escapes it", () => {
    expect(readableMessage({ bodyHtml: null, bodyText: "a <b>\nc\n\nd" }).body).toBe("<p>a &lt;b&gt;<br />c</p><p>d</p>");
  });
});
