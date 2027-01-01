import { describe, expect, it } from "vitest";

import { fieldsWithoutFallback, mergeHtml, mergeSubject, unknownMergeFields } from "./merge";

describe("merge fields", () => {
  it("fills in the fields older campaigns used", () => {
    expect(mergeHtml("<p>Hi {{firstName}}</p>", { first_name: "Jo" })).toBe("<p>Hi Jo</p>");
  });

  it("fills in a field that has markup inside it, and keeps the tags balanced", () => {
    expect(mergeHtml("<p>Hi {{<b>first</b>_name}}</p>", { first_name: "Jo" })).toBe("<p>Hi Jo<b></b></p>");
    expect(mergeHtml("<p>Hi {{<b>first_name|there}}</b></p>", {})).toBe("<p>Hi there<b></b></p>");
  });

  it("does not let a name add markup", () => {
    expect(mergeHtml("{{first_name}}", { first_name: "<img src=x>" })).toBe("&lt;img src=x&gt;");
  });

  it("keeps a subject to one line", () => {
    expect(mergeSubject("Hi {{first_name}}", { first_name: "Jo\r\nBcc: x@y.test" })).toBe("Hi Jo Bcc: x@y.test");
  });

  it("finds names we do not know, however they are written", () => {
    expect(unknownMergeFields("{{first name}} {{first_name}} {{firstName}}", "<p>{{<i>nick</i>name}}</p>")).toEqual([
      "first name",
      "nickname",
    ]);
  });

  it("lists the fields that could leave a gap", () => {
    expect(fieldsWithoutFallback("{{first_name|there}} {{company}}", "<p>{{firstName}} {{title| }}</p>")).toEqual([
      "first_name",
      "title",
      "company",
    ]);
  });

  it("leaves braces that somebody typed in an email of their own", () => {
    expect(mergeHtml("<p>Write {{first_name}} there</p>", null)).toBe("<p>Write {{first_name}} there</p>");
    expect(mergeSubject("How {{company}} works", null)).toBe("How {{company}} works");
  });
});
