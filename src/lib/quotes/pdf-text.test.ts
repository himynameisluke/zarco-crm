import { describe, expect, it } from "vitest";

import { drawable, wrapText, type Measure } from "./pdf-text";

// Every letter is as wide as the font is tall. No Korean, Arabic or astral characters.
const measure: Measure = (c) => (/[\uac00-\ud7af\u0600-\u06ff\u{10000}-\u{10ffff}]/u.test(c) ? undefined : 1);
const wrap = (text: string, letters: number) => wrapText(text, letters, 1, measure).split("\n");

describe("drawable", () => {
  it("keeps what the fonts have, and marks what they do not", () => {
    expect(drawable("Zażółć 李小龙 한국", measure)).toBe("Zażółć 李小龙 □□");
  });

  it("leaves pictures out, whole", () => {
    expect(drawable("Hi 👨‍👩‍👧 🇬🇧 👍🏽!", measure)).toBe("Hi   !");
  });

  it("puts accents typed as two characters back together", () => {
    expect(drawable("cafe\u0301", measure)).toBe("café");
  });

  it("has one kind of line break and no control characters", () => {
    expect(drawable("a\r\nb\rc\td\u0007", measure)).toBe("a\nb\nc d");
  });
});

describe("wrapText", () => {
  it("breaks between words", () => {
    expect(wrap("one two three", 7)).toEqual(["one two", "three"]);
  });

  it("splits a word wider than the line, with nothing added", () => {
    expect(wrap("see abcdefghij ok", 4)).toEqual(["see", "abcd", "efgh", "ij", "ok"]);
  });

  it("breaks Chinese anywhere, beside English too", () => {
    expect(wrap("中文报价企业", 4)).toEqual(["中文报价", "企业"]);
    expect(wrap("Zarco报价", 6)).toEqual(["Zarco报", "价"]);
  });

  it("keeps the line breaks that were typed, and empty lines", () => {
    expect(wrap("a\n\nb", 10)).toEqual(["a", "", "b"]);
    expect(wrap("", 10)).toEqual([""]);
  });

  it("loses no letter of a long text", () => {
    const text = "x".repeat(2000);
    expect(wrap(text, 37).join("")).toBe(text);
  });
});
