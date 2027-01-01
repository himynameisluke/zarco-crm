import { describe, expect, it } from "vitest";

import { emptyFields, fillTemplate, quoteHtml, replyRecipients, replySubject } from "./compose";

const a = (email: string, name: string | null = null) => ({ email, name });
const theirs = {
  direction: "in" as const, fromEmail: "jo@acme.com", fromName: "Jo",
  toRecipients: [a("alex@zarco.test"), a("sam@zarco.test")], ccRecipients: [a("ann@acme.com"), a("JO@acme.com")],
};

describe("replyRecipients", () => {
  it("answers the sender", () => {
    expect(replyRecipients(theirs, "reply", "alex@zarco.test")).toEqual({ to: [a("jo@acme.com", "Jo")], cc: [] });
  });
  it("answers everyone but me, once each", () => {
    expect(replyRecipients(theirs, "replyAll", "Alex@zarco.test")).toEqual({
      to: [a("jo@acme.com", "Jo")], cc: [a("sam@zarco.test"), a("ann@acme.com")],
    });
  });
  it("uses the address the sender asked for", () => {
    expect(replyRecipients(theirs, "reply", "alex@zarco.test", [a("desk@acme.com")]).to).toEqual([a("desk@acme.com")]);
  });
  it("carries on to the same people after my own email", () => {
    const mine = { ...theirs, direction: "out" as const, fromEmail: "alex@zarco.test", fromName: "Alex", toRecipients: [a("jo@acme.com")] };
    expect(replyRecipients(mine, "reply", "alex@zarco.test").to).toEqual([a("jo@acme.com")]);
    expect(replyRecipients(mine, "replyAll", "alex@zarco.test").cc).toEqual([a("ann@acme.com")]);
  });
  it("answers the colleague who wrote, when it was a colleague", () => {
    const sams = { ...theirs, direction: "out" as const, fromEmail: "sam@zarco.test", fromName: "Sam", toRecipients: [a("jo@acme.com"), a("alex@zarco.test")] };
    expect(replyRecipients(sams, "replyAll", "alex@zarco.test")).toEqual({
      to: [a("sam@zarco.test", "Sam")], cc: [a("jo@acme.com"), a("ann@acme.com")],
    });
  });
  it("starts a forward with nobody", () => expect(replyRecipients(theirs, "forward", "x@y.z")).toEqual({ to: [], cc: [] }));
});

describe("replySubject", () => {
  it.each([
    ["Renewal", "reply", "Re: Renewal"],
    ["RE: Re: Renewal", "replyAll", "Re: Renewal"],
    ["Re: Renewal", "forward", "Fwd: Renewal"],
    [null, "reply", "Re:"],
  ] as const)("%s", (subject, mode, expected) => expect(replySubject(subject, mode)).toBe(expected));
});

describe("templates", () => {
  const data = { first_name: "Jo <b>", company: null, title: " " };
  const template = { subject: "For {{company}}", bodyHtml: "<p>Hi {{first_name}}, {{title|there}} {{company}}</p>" };
  it("knows which fields would leave a gap", () => {
    expect(emptyFields(data, template.subject, template.bodyHtml, "{{title}} {{nonsense}}")).toEqual(["company", "title"]);
  });
  it("fills what it can and leaves the rest to be seen", () => {
    expect(fillTemplate(template, data)).toEqual({
      subject: "For {{company}}", bodyHtml: "<p>Hi Jo &lt;b&gt;, there {{company}}</p>",
    });
  });
});

it("quotes the earlier message without letting its words become markup", () => {
  const html = quoteHtml({ ...theirs, subject: "<script>", sentAt: new Date("2027-07-01T09:00:00Z") }, "<p>Hello</p>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("1 July 2027 at 10:00");
  expect(html).toContain("<p>Hello</p>");
});
