import { describe, expect, it } from "vitest";

import { isUs, makeDirectory, makeUs, matchMessage, strangers } from "./matching";

const us = makeUs(["alex@zarco.test", "sam@zarco.test", "priya.home@gmail.com"], ["zarco.co.uk", null]);
const jo = { id: "jo", email: "Jo@Acme.co.uk", organizationId: "acme" };
const ann = { id: "ann", email: "ann@gmail.com", organizationId: null };
const directory = makeDirectory([jo, ann], [{ id: "acme", domain: "acme.co.uk" }, { id: "free", domain: "gmail.com" }]);

const p = (email: string) => ({ email, name: null });
const message = (from: string, to: string[], cc: string[] = []) => ({ from: p(from), to: to.map(p), cc: cc.map(p) });

describe("who is one of us", () => {
  it("covers our domains, and a free address only exactly", () => {
    expect(isUs(us, "New.Starter@zarco.test")).toBe(true);
    expect(isUs(us, "billing@zarco.co.uk")).toBe(true);
    expect(isUs(us, "priya.home@gmail.com")).toBe(true);
    expect(isUs(us, "ann@gmail.com")).toBe(false);
  });
});

describe("matchMessage", () => {
  it("matches a contact, whatever the capitals", () => {
    expect(matchMessage(message("JO@acme.co.uk", ["alex@zarco.test"]), us, directory)).toEqual({
      direction: "in", contactId: "jo", organizationId: "acme", contactIds: ["jo"],
    });
  });
  it("matches somebody new at a known company, and at its subdomain", () => {
    const match = { direction: "in", contactId: null, organizationId: "acme", contactIds: [] };
    expect(matchMessage(message("new@acme.co.uk", ["alex@zarco.test"]), us, directory)).toEqual(match);
    expect(matchMessage(message("new@eu.acme.co.uk", ["alex@zarco.test"]), us, directory)).toEqual(match);
  });
  it("never keeps mail between ourselves", () => {
    expect(matchMessage(message("alex@zarco.test", ["sam@zarco.test"]), us, directory)).toBeNull();
    const withOurselves = makeDirectory([{ id: "x", email: "sam@zarco.test", organizationId: null }], [{ id: "z", domain: "zarco.test" }]);
    expect(matchMessage(message("alex@zarco.test", ["sam@zarco.test"]), us, withOurselves)).toBeNull();
  });
  it("never matches a company by a free mail domain", () => {
    expect(matchMessage(message("stranger@gmail.com", ["alex@zarco.test"]), us, directory)).toBeNull();
    expect(matchMessage(message("ann@gmail.com", ["alex@zarco.test"]), us, directory)?.contactId).toBe("ann");
  });
  it("counts a colleague's answer as ours, and finds a contact in Cc or Bcc", () => {
    const m = { ...message("sam@zarco.test", ["stranger@other.com"], ["jo@acme.co.uk"]), bcc: [p("ann@gmail.com")] };
    expect(matchMessage(m, us, directory)).toMatchObject({ direction: "out", contactId: "jo", contactIds: ["jo", "ann"] });
  });
});

describe("strangers", () => {
  it("is whoever wrote to us, not everyone they copied", () => {
    expect(strangers(message("new@other.com", ["alex@zarco.test", "them@other.com"]), us, directory)).toEqual([p("new@other.com")]);
  });
  it("is everyone we wrote to whom we do not know", () => {
    expect(strangers(message("alex@zarco.test", ["jo@acme.co.uk", "a@other.com"], ["b@other.com", "sam@zarco.test"]), us, directory)).toEqual(
      [p("a@other.com"), p("b@other.com")],
    );
  });
  it("leaves out machines and round robins", () => {
    expect(strangers(message("no-reply@other.com", ["alex@zarco.test"]), us, directory)).toEqual([]);
    const crowd = Array.from({ length: 11 }, (_, i) => `p${i}@other.com`);
    expect(strangers(message("alex@zarco.test", crowd), us, directory)).toEqual([]);
  });
});
