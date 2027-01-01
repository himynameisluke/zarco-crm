import { describe, expect, it } from "vitest";

import { makeDirectory, makeUs } from "./matching";
import { describeMeeting, readMeeting, type GraphEvent } from "./meetings";

const us = makeUs(["alex@zarco.test"]);
const directory = makeDirectory([{ id: "jo", email: "jo@acme.com", organizationId: "acme" }], [{ id: "acme", domain: "acme.com" }]);
const who = (address: string, name = "") => ({ emailAddress: { address, name } });
const event: GraphEvent = {
  id: "1", iCalUId: "ical-1", subject: " Review ",
  start: { dateTime: "2027-07-15T09:00:00.0000000" }, end: { dateTime: "2027-07-15T09:45:00.0000000" },
  organizer: who("alex@zarco.test", "Alex"), attendees: [who("alex@zarco.test"), who("Jo@Acme.com", "Jo Smith")],
  onlineMeeting: { joinUrl: "https://teams.example/x" },
};

describe("readMeeting", () => {
  it("reads a meeting with a contact, with its times in UTC", () => {
    expect(readMeeting(event, us, directory)).toMatchObject({
      id: "ical-1", title: "Review", startsAt: "2027-07-15T09:00:00.000Z", endsAt: "2027-07-15T09:45:00.000Z",
      attendees: [{ email: "jo@acme.com", name: "Jo Smith" }], contactId: "jo", joinUrl: "https://teams.example/x",
    });
  });
  it.each<Partial<GraphEvent>>([
    { isCancelled: true },
    { sensitivity: "private" },
    { sensitivity: "confidential" },
    { responseStatus: { response: "declined" } },
    { attendees: [who("sam@zarco.test")] },
    { attendees: [who("stranger@other.com")] },
    { start: undefined },
  ])("leaves out %j", (change) => expect(readMeeting({ ...event, ...change }, us, directory)).toBeNull());
  it("does not pass on an address that is not https", () => {
    expect(readMeeting({ ...event, onlineMeeting: { joinUrl: "javascript:alert(1)" } }, us, directory)?.joinUrl).toBeNull();
  });
});

describe("describeMeeting", () => {
  const times = { startsAt: "2027-07-15T09:00:00.000Z", endsAt: "2027-07-15T10:30:00.000Z" };
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ email: `p${i}@a.com`, name: `P${i}` }));
  it.each([
    [1, "With P0, 1.5 hours"],
    [2, "With P0 and P1, 1.5 hours"],
    [6, "With P0, P1, P2 and 3 others, 1.5 hours"],
  ])("%i people", (n, text) => expect(describeMeeting({ attendees: people(n), ...times })).toBe(text));
});
