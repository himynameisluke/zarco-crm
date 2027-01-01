import { expect, it } from "vitest";

import { interrupted, isUnconfirmed, noAnswer } from "./outcome";

it("knows an email that nobody can vouch for from one that went and one that did not", () => {
  expect(isUnconfirmed({ status: "sent", failureReason: noAnswer("mailbox") })).toBe(true);
  expect(isUnconfirmed({ status: "sent", failureReason: null })).toBe(false);
  expect(isUnconfirmed({ status: "failed", failureReason: "Microsoft 365 is having trouble." })).toBe(false);
});

it("says where to look, and never that it failed", () => {
  for (const say of [noAnswer, interrupted]) {
    expect(say("mailbox")).toContain("Look in Sent Items");
    expect(say("resend")).toMatch(/Look in (its|Resend's) list of emails/);
    expect(say("mailbox")).not.toMatch(/fail|not sent/i);
  }
});
