import { describe, expect, it } from "vitest";

import { parseHtml } from "./parse-html";

const title = async (html: string) => (await parseHtml(html))?.("title").text();

describe("parseHtml", () => {
  it("reads whole pages, broken pages and nothing at all", async () => {
    expect(await title("<title>Acme</title><p>Hello")).toBe("Acme");
    expect(await title(`<title>Ac${"m".repeat(20_000)}e</title>`)).toHaveLength(20_003);
    expect(await title("<title>Never closed")).toBe("Never closed");
    expect((await parseHtml(`${"<p>é ".repeat(9000)}<b>end`))?.("b").text()).toBe("end");
    expect((await parseHtml(""))?.("body").length).toBe(1);
    expect((await parseHtml("<div>".repeat(300) + "x"))?.("body").text()).toBe("x");
  });

  it.each([
    ["tags that are never closed", "<div>", ""],
    ["formatting that is never closed", "<b>", ""],
    ["tables in links in tables", '<a href="/x"><table><tr><td>', ""],
    ["closing tags that close nothing", "<b><table><tr><td></b></td></tr></table>", ""],
    ["deep nesting that is closed again", "<div>", "</div>"],
  ])("gives up at once on %s", async (_, open, close) => {
    const many = Math.floor(900_000 / (open.length + close.length));
    const before = process.cpuUsage();
    expect(await parseHtml(open.repeat(many) + close.repeat(many))).toBeNull();
    expect(process.cpuUsage(before).user / 1e6).toBeLessThan(5);
  }, 30_000);

  it("gives up on formatting that every new paragraph has to repeat", async () => {
    const page = Array.from({ length: 40_000 }, (_, i) => `<p><b id="${i}"></p>`).join("");
    expect(await parseHtml(page)).toBeNull();
  }, 30_000);
});
