import { describe, expect, it } from "vitest";

import { dateInput, givenFields, webAddress } from "./inputs";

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

describe("dateInput", () => {
  it("takes a day that exists, and no other", () => {
    expect(dateInput.safeParse("2028-02-29").success).toBe(true);
    for (const wrong of ["2027-02-29", "2027-13-01", "0000-01-01", "1 May", ""]) {
      expect(dateInput.safeParse(wrong).success).toBe(false);
    }
  });
});
