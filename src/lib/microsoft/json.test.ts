import { describe, expect, it } from "vitest";

import { parseJson } from "./json";

describe("parseJson", () => {
  it("reads ordinary answers as they are", () => {
    expect(parseJson('{"a":["b",1,null,{"c":"😀 \\u00e9"}]}')).toEqual({ a: ["b", 1, null, { c: "😀 é" }] });
  });

  it("drops a NUL, wherever it is", () => {
    expect(parseJson('{"subject":"Off\\u0000er","to":[{"name":"\\u0000"}]}')).toEqual({ subject: "Offer", to: [{ name: "" }] });
  });

  it("replaces half an emoji, and keeps a whole one", () => {
    expect(parseJson('{"a":"\\ud83d cut","b":"\\ud83d\\ude00 whole","c":"\\ude00"}')).toEqual({
      a: "\ufffd cut",
      b: "😀 whole",
      c: "\ufffd",
    });
  });

  it("leaves text that only looks like one", () => {
    expect(parseJson('{"a":"\\\\u0000"}')).toEqual({ a: "\\u0000" });
  });
});
