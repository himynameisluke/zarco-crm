import { expect, it } from "vitest";

import { whyItWaits } from "./waiting";

const now = Date.parse("2027-01-04T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000);
const box = { status: "active" as const, lastError: null, lastSyncedAt: ago(5) };

it("lets a sequence go on from a mailbox that was read lately", () => {
  expect(whyItWaits(box, now)).toBeNull();
  expect(whyItWaits({ ...box, lastSyncedAt: ago(30) }, now)).toBeNull();
});

it.each([
  ["is not connected", null],
  ["is not connected", { ...box, status: "disconnected" as const }],
  ["has to be connected again", { ...box, status: "needs_reconnect" as const }],
  ["is paused", { ...box, status: "paused" as const }],
  ["could not be read the last time", { ...box, lastError: "Microsoft 365 is having trouble." }],
  ["has not been read in the last half hour", { ...box, lastSyncedAt: ago(31) }],
  ["has not been read in the last half hour", { ...box, lastSyncedAt: null }],
])("waits when the mailbox %s", (why, mailbox) => expect(whyItWaits(mailbox, now)).toBe(why));
