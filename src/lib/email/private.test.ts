import { describe, expect, it } from "vitest";

import { makeUs } from "./matching";
import { hasPrivate, isPrivate, privateChoices, readPrivateEntry } from "./private";

const us = makeUs(["alex@zarco.test", "helper@gmail.com"], ["zarco.test"]);

describe("readPrivateEntry", () => {
  it("takes an address or a domain, however it was typed", () => {
    expect(readPrivateEntry(" Jo@Example.com ", us)).toEqual({ entry: "jo@example.com" });
    expect(readPrivateEntry("example.com", us)).toEqual({ entry: "example.com" });
    expect(readPrivateEntry("@Example.co.uk", us)).toEqual({ entry: "example.co.uk" });
    expect(readPrivateEntry("https://www.example.com/about", us)).toEqual({ entry: "example.com" });
    expect(readPrivateEntry("hotmail.co.uk", us)).toEqual({ entry: "hotmail.co.uk" });
  });

  it.each(["", "jo", "jo@", "jo@example", "jo@example.com, sam@example.com", "exa mple.com", "ex%mple.com", "_.com"])(
    "refuses %j",
    (text) => expect(readPrivateEntry(text, us)).toHaveProperty("error"),
  );

  it("refuses colleagues, our own domain and endings that anybody can have", () => {
    for (const text of ["sam@zarco.test", "helper@gmail.com", "zarco.test", "gmail.com", "co.uk"]) {
      expect(readPrivateEntry(text, us), text).toHaveProperty("error");
    }
    expect(readPrivateEntry("somebody@gmail.com", us)).toEqual({ entry: "somebody@gmail.com" });
  });
});

describe("isPrivate", () => {
  it("covers a whole address, or a domain and everything under it", () => {
    expect(isPrivate(["jo@example.com"], "JO@example.com ")).toBe(true);
    expect(isPrivate(["jo@example.com"], "sam@example.com")).toBe(false);
    expect(isPrivate(["example.com"], "sam@example.com")).toBe(true);
    expect(isPrivate(["example.com"], "sam@mail.example.com")).toBe(true);
    expect(isPrivate(["example.com"], "sam@notexample.com")).toBe(false);
    expect(isPrivate(["example.com"], "sam@example.com.au")).toBe(false);
    expect(isPrivate([], "sam@example.com")).toBe(false);
  });

  it("counts anybody on a message", () => {
    const list = ["jo@example.com"];
    const message = (who: "from" | "to" | "cc" | "bcc" | null) => {
      const on = (field: string) => [{ email: field === who ? "jo@example.com" : "claire@client.example" }];
      return { from: on("from")[0], to: on("to"), cc: on("cc"), bcc: on("bcc") };
    };
    for (const who of ["from", "to", "cc", "bcc"] as const) expect(hasPrivate(list, message(who)), who).toBe(true);
    expect(hasPrivate(list, message(null))).toBe(false);
  });
});

it("offers the domain as well, unless it is open to anyone", () => {
  expect(privateChoices("Jo@mail.example.co.uk")).toEqual(["jo@mail.example.co.uk", "example.co.uk"]);
  expect(privateChoices("jo@gmail.com")).toEqual(["jo@gmail.com"]);
});
