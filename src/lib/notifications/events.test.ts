import { describe, expect, it } from "vitest";

import { deliveriesFor, toldKey, type JobEvent } from "./events";

const event = (n: number, ownerId: string | null = null): JobEvent => ({
  key: `k${n}`,
  kind: "licence_alert",
  title: `Event ${n}`,
  body: "",
  href: "/licences",
  organizationId: null,
  ownerId,
});
const summary = { title: (n: number) => `${n} things changed`, href: "/licences", key: "run-1" };
const many = (count: number, owner?: string) => Array.from({ length: count }, (_, i) => event(i, owner));
const deliver = (events: JobEvent[], members: string[], told: string[] = []) =>
  deliveriesFor(events, members, new Set(told), summary).map((d) => ({
    userId: d.userId,
    messages: d.messages.map((m) => m.key),
    quiet: d.quiet.length,
  }));

describe("deliveries", () => {
  it("go to the owner, or to everyone when there is none or they have left", () => {
    expect(deliver([event(1, "a"), event(2), event(3, "gone")], ["a", "b"])).toEqual([
      { userId: "a", messages: ["k1", "k2", "k3"], quiet: 0 },
      { userId: "b", messages: ["k2", "k3"], quiet: 0 },
    ]);
  });

  it("become one message when there are too many", () => {
    expect(deliver(many(8), ["a"])[0]).toMatchObject({ quiet: 0, messages: { length: 8 } });
    const [{ messages, quiet }] = deliveriesFor(many(500), ["a"], new Set(), summary);
    expect(messages).toEqual([
      { key: "run-1", kind: "licence_alert", title: "500 things changed", body: "Event 0. Event 1. Event 2, and 497 more.", href: "/licences" },
    ]);
    expect(quiet).toHaveLength(500);
  });

  it("leave out what somebody has been told already, before counting", () => {
    const told = many(12).map((e) => toldKey("a", e.key));
    expect(deliver(many(13), ["a"], told)).toEqual([{ userId: "a", messages: ["k12"], quiet: 0 }]);
    expect(deliver(many(12), ["a"], told)).toEqual([]);
  });

  it("leave out what is only for a timeline", () => {
    expect(deliver([{ ...event(1), only: "timeline" }, { ...event(2), only: "bell" }], ["a"])[0].messages).toEqual(["k2"]);
  });

  it("are none when nothing happened or nobody is there", () => {
    expect(deliver([], ["a"])).toEqual([]);
    expect(deliver(many(3), [])).toEqual([]);
  });
});
