import { describe, expect, it } from "vitest";

import { campaignChecks, isBlocked, type CheckInput } from "./checks";

const ready: CheckInput = {
  campaignId: "c1",
  subject: "Hello",
  bodyText: "Some news",
  hasPreviewText: true,
  audience: { listId: "l1", total: 3, reachable: 3 },
  unknownFields: [],
  missing: {},
  hasCompanyDetails: true,
  sender: { via: "resend", connected: true, domainOk: true, fromEmail: "news@zarco.test", reportsBack: true },
  isAdmin: true,
};
const titles = (input: Partial<CheckInput>) => campaignChecks({ ...ready, ...input }).map((c) => `${c.level}: ${c.title}`);

describe("campaignChecks", () => {
  it("has nothing to say about a campaign that is ready", () => {
    expect(campaignChecks(ready)).toEqual([]);
  });

  it("stops an empty email", () => {
    expect(titles({ subject: " ", bodyText: "" })).toEqual(["stop: There is no subject", "stop: The email is empty"]);
  });

  it("tells no list, an empty list and a list nobody on can be emailed apart", () => {
    expect(titles({ audience: null })).toEqual(["stop: No list is chosen"]);
    expect(titles({ audience: { listId: "l1", total: 0, reachable: 0 } })).toEqual(["stop: Nobody is in the list"]);
    expect(titles({ audience: { listId: "l1", total: 2, reachable: 0 } })).toEqual(["stop: Nobody in the list can be emailed"]);
  });

  it("stops a From address at a domain that is not ours", () => {
    const sender = { ...ready.sender, domainOk: false, fromEmail: "boss@bank.test" } as CheckInput["sender"];
    const checks = campaignChecks({ ...ready, sender });
    expect(isBlocked(checks)).toBe(true);
    expect(checks[0]).toMatchObject({ title: "Email cannot be sent from boss@bank.test", about: "sender" });
  });

  it("stops somebody sending from a colleague's mailbox", () => {
    const sender = { via: "mailbox", connected: true, isOwn: false, email: "sam@zarco.test" } as const;
    expect(titles({ sender })).toEqual(["stop: This goes from sam@zarco.test"]);
  });

  it("stops an unknown field and a missing company address", () => {
    expect(titles({ unknownFields: ["frist_name"], hasCompanyDetails: false })).toEqual([
      "stop: {{frist_name}} is not a field we know",
      "stop: Your company name and address are missing",
    ]);
  });

  it("only warns about gaps, and counts the people", () => {
    const checks = campaignChecks({ ...ready, missing: { first_name: 1, company: 4, title: 0 } });
    expect(checks.map((c) => c.title)).toEqual([
      "1 person will see a gap where their first name should be",
      "4 people will see a gap where their company should be",
    ]);
    expect(isBlocked(checks)).toBe(false);
  });

  it("marks only what is about the sender, so that a test can go without a list", () => {
    const checks = campaignChecks({ ...ready, audience: null, sender: { ...ready.sender, connected: false } as CheckInput["sender"] });
    expect(checks.map((c) => c.about)).toEqual([undefined, "sender"]);
  });
});
