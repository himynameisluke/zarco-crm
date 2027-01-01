import { describe, expect, it } from "vitest";

import { decodeText } from "./decode";

const latin1 = (text: string) => Buffer.from(text, "latin1");

describe("decodeText", () => {
  it("reads UTF-8 whatever the page claims", () => {
    expect(decodeText(Buffer.from("Café £5 Zoë"), "text/html; charset=iso-8859-1")).toBe("Café £5 Zoë");
    expect(decodeText(Buffer.from('<meta charset="windows-1252">Łódź'))).toContain("Łódź");
  });
  it("reads other encodings from the header, then the page", () => {
    expect(decodeText(latin1("Café"), "text/html; charset=ISO-8859-1")).toBe("Café");
    expect(decodeText(Buffer.from([0x3c, 0x6d, 0x65, 0x74, 0x61, 0x20, ...latin1('charset="windows-1251">'), 0xcf, 0xf0]))).toContain("Пр");
  });
  it("does not believe a page that says UTF-8 and is not", () => {
    expect(decodeText(latin1('<meta charset="utf-8">Café £5'))).toContain("Café £5");
  });
  it("copes with an encoding nobody has heard of, a cut character and nothing at all", () => {
    expect(decodeText(latin1("Café"), "text/html; charset=x-made-up")).toBe("Café");
    expect(decodeText(Buffer.from("Zoë").subarray(0, 3), "", true)).toBe("Zo");
    expect(decodeText(Buffer.alloc(0))).toBe("");
  });
  it("reads UTF-16", () => {
    expect(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Zoë", "utf16le")]))).toBe("Zoë");
  });
});
