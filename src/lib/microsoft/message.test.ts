import { describe, expect, it } from "vitest";

import {
  baseSubject,
  failedAddress,
  failureReason,
  isAutoReply,
  isMarkedPrivate,
  isNewsletter,
  isTemporaryFailure,
  looksLikeBounce,
  readEnvelope,
  repliesTo,
} from "./message";

const h = (name: string, value: string) => [{ name, value }];
const from = (address: string, name = "") => ({ emailAddress: { address, name } });
const whole = {
  id: "1", conversationId: "c", subject: " Hello ", from: from("Jo@Acme.com", "Jo"), toRecipients: [from("alex@zarco.test"), from("ALEX@zarco.test")],
  receivedDateTime: "2027-01-04T10:00:00Z", sentDateTime: "2027-01-04T09:59:00Z", bodyPreview: "Hi\r\n  there",
};

describe("readEnvelope", () => {
  it("tidies what Graph sends", () => {
    expect(readEnvelope(whole)).toMatchObject({
      subject: "Hello", preview: "Hi there", from: { email: "jo@acme.com", name: "Jo" }, to: [{ email: "alex@zarco.test", name: null }],
      sentAt: new Date("2027-01-04T09:59:00Z"),
    });
  });
  it("does not believe a sender whose clock is ahead", () => {
    expect(readEnvelope({ ...whole, sentDateTime: "2031-01-01T00:00:00Z" })?.sentAt).toEqual(new Date("2027-01-04T10:00:00Z"));
  });
  it("skips drafts, removals, calendar answers and mail from nobody", () => {
    expect(readEnvelope({ ...whole, isDraft: true })).toBeNull();
    expect(readEnvelope({ id: "1", "@removed": { reason: "deleted" } })).toBeNull();
    expect(readEnvelope({ ...whole, "@odata.type": "#microsoft.graph.eventMessageResponse" })).toBeNull();
    expect(readEnvelope({ ...whole, from: null })).toBeNull();
  });
});

describe("isNewsletter", () => {
  it.each([
    ["list-unsubscribe", "<mailto:x@y.z>"],
    ["List-ID", "<news.y.z>"],
    ["Precedence", "bulk"],
  ])("%s", (name, value) => expect(isNewsletter(h(name, value))).toBe(true));
  it("lets ordinary mail through", () => {
    expect(isNewsletter(h("Precedence", "normal"))).toBe(false);
    expect(isNewsletter(undefined)).toBe(false);
  });
});

describe("isAutoReply", () => {
  it("knows an out of office", () => {
    expect(isAutoReply("Automatic reply: Renewal", undefined)).toBe(true);
    expect(isAutoReply("Out of Office: back Monday", undefined)).toBe(true);
    expect(isAutoReply("Re: Renewal", h("Auto-Submitted", "auto-replied"))).toBe(true);
  });
  it("does not mistake a person for one", () => {
    expect(isAutoReply("Re: Renewal", h("Auto-Submitted", "no"))).toBe(false);
    expect(isAutoReply("Re: out of office cover", undefined)).toBe(false);
  });
});

describe("isMarkedPrivate", () => {
  const marked = (value: string) => ({ singleValueExtendedProperties: [{ id: "Integer 0x36", value }] });
  it("knows what Outlook calls personal and private", () => {
    expect(isMarkedPrivate(marked("1"))).toBe(true);
    expect(isMarkedPrivate(marked("2"))).toBe(true);
  });
  it("takes confidential and normal for work", () => {
    expect(isMarkedPrivate(marked("3"))).toBe(false);
    expect(isMarkedPrivate(marked("0"))).toBe(false);
    expect(isMarkedPrivate({})).toBe(false);
  });
  it("goes by the header when that is all there is", () => {
    expect(isMarkedPrivate({ internetMessageHeaders: h("Sensitivity", "Private") })).toBe(true);
    expect(isMarkedPrivate({ internetMessageHeaders: h("sensitivity", "Company-Confidential") })).toBe(false);
  });
});

it("lists the messages being answered, the nearest first", () => {
  expect(repliesTo([{ name: "References", value: "<a@x>\r\n <b@x> <c@x>" }, { name: "In-Reply-To", value: "<c@x>" }])).toEqual([
    "<c@x>", "<b@x>", "<a@x>",
  ]);
});

it("compares subjects without their prefixes", () => {
  expect(baseSubject("RE: Fwd: re[2]: Your Renewal ")).toBe("your renewal");
  expect(baseSubject("Undeliverable: Your renewal")).toBe("your renewal");
  expect(baseSubject("Regarding: x")).toBe("regarding: x");
});

describe("bounces", () => {
  const notice = (email: string, subject: string) => ({ from: { email, name: null }, subject });
  it.each([
    notice("postmaster@acme.com", "Undeliverable: Your renewal"),
    notice("microsoftexchange329e71ec88ae4615bbc36ab6ce41109e@zarco.onmicrosoft.com", "Undeliverable: Hello"),
    notice("mailer-daemon@googlemail.com", "Delivery Status Notification (Failure)"),
    notice("mailer-daemon@yahoo.com", "Failure Notice"),
    notice("mailer-daemon@x.com", "Returned mail: see transcript for details"),
    notice("mailer-daemon@x.com", "Mail delivery failed: returning message to sender"),
  ])("$subject", (n) => expect(looksLikeBounce(n)).toBe(true));
  it("is not a person writing about one, or a warning of a delay", () => {
    expect(looksLikeBounce(notice("jo@acme.com", "Undeliverable: Your renewal"))).toBe(false);
    expect(looksLikeBounce(notice("postmaster@acme.com", "Delivery delayed: Your renewal"))).toBe(false);
    expect(looksLikeBounce(notice("mailer-daemon@x.com", "Warning: message not yet been delivered, will keep trying"))).toBe(false);
    expect(looksLikeBounce(notice("postmaster@acme.com", "Your monthly report"))).toBe(false);
  });
  const isOurs = (email: string) => email.endsWith("@zarco.test");
  it("says who it is about", () => {
    expect(failedAddress("Final-Recipient: rfc822; Jo@Acme.com\nFrom: x@y.com", isOurs)).toBe("jo@acme.com");
    expect(failedAddress("Your message to jo@acme.com couldn't be delivered. From: alex@zarco.test Cc: ann@b.com", isOurs)).toBe("jo@acme.com");
    expect(failedAddress("alex@zarco.test wrote to postmaster@acme.com", isOurs)).toBeNull();
  });
  it("says why", () => {
    expect(failureReason("Remote server returned '550 5.1.10 RESOLVER.ADR.RecipientNotFound'")).toBe("That address does not exist");
    expect(failureReason("Your message couldn’t be delivered. jo wasn’t found at example.org.")).toBe("That address does not exist");
    expect(failureReason("552 5.2.2 mailbox full")).toBe("Their mailbox is full");
    expect(failureReason("554 5.7.1 rejected due to policy")).toBe("Their mail system refused it");
    expect(failureReason("550 5.4.300 Message expired")).toBe("Their mail server did not answer in time");
    expect(failureReason("Something else")).toBe("It could not be delivered");
  });
  it("knows a full mailbox from a wrong address", () => {
    expect(isTemporaryFailure(failureReason("552 5.2.2 mailbox full"))).toBe(true);
    expect(isTemporaryFailure(failureReason("550 5.1.10 RecipientNotFound"))).toBe(false);
  });
});
