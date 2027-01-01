import { describe, expect, it } from "vitest";

import { deliveredCount, people, percent, type SendCounts } from "./figures";

const counts = (over: Partial<SendCounts>): SendCounts => ({
  total: 0, waiting: 0, notSent: 0, sent: 0, unconfirmed: 0, arrived: 0, opened: 0, clicked: 0, replied: 0, bounced: 0, optedOut: 0, ...over,
});

describe("percent", () => {
  it("has nothing to say about nothing", () => {
    expect(percent(0, 0)).toBe("—");
    expect(percent(3, 0)).toBe("—");
    expect(percent(0, 20)).toBe("0%");
  });

  it("never rounds something to nothing, or most to all", () => {
    expect(percent(1, 1000)).toBe("<1%");
    expect(percent(999, 1000)).toBe("99%");
    expect(percent(1000, 1000)).toBe("100%");
    expect(percent(1, 3)).toBe("33%");
    // An open can be reported before the delivery is.
    expect(percent(5, 4)).toBe("100%");
  });
});

describe("delivered", () => {
  const c = counts({ sent: 10, bounced: 1, arrived: 4 });

  it("uses Resend's reports, and does not guess without them", () => {
    expect(deliveredCount(c, "resend", true)).toEqual({ value: 4, isEstimate: false, of: 4, word: "delivered" });
    expect(deliveredCount(c, "resend", false)).toEqual({ value: null, isEstimate: false, of: 10, word: "sent" });
  });

  it("says when it is guessing, for a mailbox", () => {
    expect(deliveredCount(c, "mailbox", false)).toEqual({ value: 9, isEstimate: true, of: 9, word: "delivered" });
    expect(deliveredCount(counts({}), "mailbox", false).value).toBe(0);
  });
});

it("counts people in words", () => {
  expect(people(1)).toBe("1 person");
  expect(people(0)).toBe("0 people");
  expect(people(1200)).toBe("1,200 people");
});
