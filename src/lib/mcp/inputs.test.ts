import { describe, expect, it } from "vitest";

import { givenFields, webAddress } from "./inputs";

describe("webAddress", () => {
  it("takes http and https only", () => {
    expect(webAddress.safeParse(" https://acme.co.uk/a ").data).toBe("https://acme.co.uk/a");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "JaVaScript:x", "acme.co.uk", ""]) {
      expect(webAddress.safeParse(bad).success).toBe(false);
    }
  });
});

describe("givenFields", () => {
  it("leaves out what was not given, and clears what was given empty", () => {
    expect(givenFields({ a: undefined, b: null, c: "  ", d: " x ", e: 0 })).toEqual({ b: null, c: null, d: "x", e: 0 });
  });
  it("is empty when nothing was given", () => expect(givenFields({ a: undefined })).toEqual({}));
});
