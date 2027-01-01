import { describe, expect, it } from "vitest";

import {
  companyDomains,
  companyNameFromDomain,
  domainFromWebsite,
  isFreeMail,
  isMachineAddress,
  parseAddresses,
  splitName,
} from "./addresses";

describe("companyDomains", () => {
  it("offers the domain and its parents, most exact first", () => {
    expect(companyDomains("mail.eu.acme.co.uk")).toEqual(["mail.eu.acme.co.uk", "eu.acme.co.uk", "acme.co.uk"]);
  });
  it("never offers a free mail provider or a shared ending", () => {
    expect(companyDomains("gmail.com")).toEqual([]);
    expect(companyDomains("hotmail.co.uk")).toEqual([]);
    expect(companyDomains("co.uk")).toEqual([]);
    expect(companyDomains("")).toEqual([]);
  });
});

describe("isFreeMail", () => {
  it.each(["jo@gmail.com", "JO@Outlook.com", "btinternet.com"])("%s", (a) => expect(isFreeMail(a)).toBe(true));
  it("is not fooled by a look-alike", () => expect(isFreeMail("jo@gmail.com.acme.co.uk")).toBe(false));
});

describe("domainFromWebsite", () => {
  it.each([
    ["https://www.Acme.co.uk/about?x=1", "acme.co.uk"],
    ["acme.io", "acme.io"],
    ["http://acme.io:8080", "acme.io"],
    ["", null],
    [null, null],
    ["none", null],
  ])("%s", (from, to) => expect(domainFromWebsite(from)).toBe(to));
});

describe("isMachineAddress", () => {
  it.each([
    "no-reply@x.com", "noreply+abc@x.com", "do_not_reply@x.com", "mailer-daemon@x.com", "postmaster@x.com",
    "notifications@github.com", "bounce-123@x.com", "MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@x.com",
  ])("%s", (a) => expect(isMachineAddress(a)).toBe(true));
  it.each(["jo@x.com", "sales@x.com", "notley@x.com", "info@x.com", "reply@x.com"])("%s is a person or a team", (a) =>
    expect(isMachineAddress(a)).toBe(false),
  );
});

describe("splitName", () => {
  it.each([
    ["Jo Smith", { firstName: "Jo", lastName: "Smith" }],
    ["Smith, Jo", { firstName: "Jo", lastName: "Smith" }],
    ["Jo van der Berg (Acme)", { firstName: "Jo", lastName: "van der Berg" }],
    ["Sean O'Brien", { firstName: "Sean", lastName: "O'Brien" }],
    ["'Jo Smith'", { firstName: "Jo", lastName: "Smith" }],
    ["jo.smith@acme.com", { firstName: "Jo", lastName: "Smith" }],
    [null, { firstName: "Jo", lastName: "Smith" }],
  ])("%s", (name, expected) => expect(splitName(name, "jo.smith@acme.com")).toEqual(expected));
});

it("guesses a company name from a domain", () => {
  expect(companyNameFromDomain("mail.harrow-dene.co.uk")).toBe("Harrow Dene");
});

describe("parseAddresses", () => {
  it("reads what people paste", () => {
    expect(parseAddresses('"Smith, Jo" <Jo@Acme.com>; sam@acme.com, \n ann@acme.com bob@acme.com')).toEqual({
      valid: [
        { email: "jo@acme.com", name: "Smith, Jo" },
        { email: "sam@acme.com", name: null },
        { email: "ann@acme.com", name: null },
        { email: "bob@acme.com", name: null },
      ],
      invalid: [],
    });
  });
  it("gives back what is not an address", () => {
    expect(parseAddresses("jo@, hello, jo@acme, <script>@x")).toEqual({
      valid: [],
      invalid: ["jo@", "hello", "jo@acme", "<script>@x"],
    });
  });
});
