import { expect, test } from "vitest";

import { combineEngagement, type Engagement } from "./engagement";

const event = (did: Engagement["did"], hour: number, what = "Hello", href = "/contacts/1"): Engagement => ({
  who: "Nadia",
  did,
  what,
  href,
  at: new Date(Date.UTC(2027, 0, 1, hour)),
});

test("six opens and a click of one email are one line, dated by the latest", () => {
  const lines = combineEngagement([event("opened", 1), event("clicked", 2), event("opened", 5)], 10);
  expect(lines).toEqual([event("clicked", 5)]);
});

test("different emails and people stay apart, newest first, cut to the limit", () => {
  const lines = combineEngagement([event("opened", 1), event("opened", 3, "Other"), event("opened_quote", 2, "Q-1", "/quotes/1")], 2);
  expect(lines.map((l) => l.what)).toEqual(["Other", "Q-1"]);
  expect(combineEngagement([], 5)).toEqual([]);
});
