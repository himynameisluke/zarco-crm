import { describe, expect, it } from "vitest";

import { parseAddresses } from "./addresses";

const emails = (text: string) => parseAddresses(text).people.map((p) => p.email);

describe("pasted addresses", () => {
  it("reads one a line, a row of them, and the To field of an email", () => {
    expect(emails("jo@x.com\n\n al@y.co.uk \r\n")).toEqual(["jo@x.com", "al@y.co.uk"]);
    expect(emails("jo@x.com, al@y.com; bo@z.com")).toEqual(["jo@x.com", "al@y.com", "bo@z.com"]);
    expect(emails('"Jo Smith" <jo@x.com>, Al <al@y.com>')).toEqual(["jo@x.com", "al@y.com"]);
  });

  it("keeps names", () => {
    expect(parseAddresses("Jo Smith <Jo@X.com>").people).toEqual([{ email: "jo@x.com", firstName: "Jo", lastName: "Smith" }]);
    expect(parseAddresses("Jo,Van Dyke,jo@x.com").people[0]).toMatchObject({ firstName: "Jo", lastName: "Van Dyke" });
    expect(parseAddresses("Zoë\tO’Neil\tzoe@x.com").people[0]).toMatchObject({ firstName: "Zoë", lastName: "O’Neil" });
    expect(parseAddresses("jo@x.com").people[0]).toMatchObject({ firstName: null, lastName: null });
  });

  it("counts an address once, whatever its case", () => {
    expect(emails("jo@x.com\nJO@x.com")).toEqual(["jo@x.com"]);
  });

  it("gives back what it cannot read", () => {
    const { people, unreadable } = parseAddresses("name,email\njo@x\njo@x.com.");
    expect(people.map((p) => p.email)).toEqual(["jo@x.com"]);
    expect(unreadable).toEqual(["name,email", "jo@x"]);
    expect(parseAddresses("")).toEqual({ people: [], unreadable: [] });
  });
});
