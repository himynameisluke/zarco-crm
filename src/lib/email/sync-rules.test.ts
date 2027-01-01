import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { givesUp } from "./ingest";
import { troubleSince } from "./sync";

const now = Date.parse("2027-01-04T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

describe("doing without a message that cannot be read", () => {
  it("waits an hour for the odd one", () => {
    expect(givesUp(undefined, 1, now)).toBe(false);
    expect(givesUp(ago(59), 1, now)).toBe(false);
    expect(givesUp(ago(60), 2, now)).toBe(true);
  });
  it("waits a day when there are several, as then it is not the messages", () => {
    expect(givesUp(ago(120), 3, now)).toBe(false);
    expect(givesUp(ago(24 * 60), 3, now)).toBe(true);
  });
});

describe("since when a mailbox has been failing", () => {
  it("counts from the first failure, whatever the reason", () => {
    expect(troubleSince({ failingSince: ago(50), triedAt: ago(5), lockedUntil: undefined }, now)).toBe(ago(50));
  });
  it("counts a run that was cut off in the middle", () => {
    expect(troubleSince({ failingSince: undefined, triedAt: ago(5), lockedUntil: ago(3) }, now)).toBe(ago(5));
  });
  it("does not count a mailbox that is well, was paused, or was never tried", () => {
    expect(troubleSince({ failingSince: undefined, triedAt: ago(5), lockedUntil: undefined }, now)).toBeNull();
    expect(troubleSince({ failingSince: ago(600), triedAt: ago(120), lockedUntil: undefined }, now)).toBeNull();
    expect(troubleSince({ failingSince: undefined, triedAt: undefined, lockedUntil: undefined }, now)).toBeNull();
  });
});
