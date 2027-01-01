import { describe, expect, it } from "vitest";

import { domainKind, parentDomain, toDomain, topDomain } from "./domain";

describe("toDomain", () => {
  it.each([
    ["acme.co.uk", "acme.co.uk"],
    ["  WWW.Acme.co.uk/ ", "acme.co.uk"],
    ["https://www.acme.co.uk/about?x=1", "acme.co.uk"],
    ["http://shop.acme.com:8080", "shop.acme.com"],
    ["acme.com.", "acme.com"],
    ["info@acme.com", "acme.com"],
    ["müller.de", "xn--mller-kva.de"],
  ])("%s", (input, expected) => expect(toDomain(input)).toBe(expected));
  it.each(["", "  ", null, undefined, "acme", "localhost", "10.0.0.1", "2130706433", "http://[::1]/", "two words.com", "-.com", "a..b"])(
    "%j has none",
    (input) => expect(toDomain(input)).toBeNull(),
  );
});

describe("whose domain it is", () => {
  it("knows free email, social pages and site builders", () => {
    expect(domainKind("gmail.com")).toBe("free-email");
    expect(domainKind("facebook.com")).toBe("social");
    expect(domainKind("uk.linkedin.com")).toBe("social");
    expect(domainKind("acme.wixsite.com")).toBe("hosted");
    expect(domainKind("acme.co.uk")).toBe("own");
    expect(domainKind("notfacebook.com")).toBe("own");
  });
  it("finds the top domain", () => {
    expect(parentDomain("acme.co.uk")).toBeNull();
    expect(parentDomain("acme.com")).toBeNull();
    expect(parentDomain("shop.acme.co.uk")).toBe("acme.co.uk");
    expect(topDomain("a.b.shop.acme.co.uk")).toBe("acme.co.uk");
    expect(topDomain("co.uk")).toBe("co.uk");
  });
});
