import { describe, expect, it } from "vitest";

import { bandOf, endedMessage, endWord, mayLapse, needsSomebody, noticeDue, noticeMessage } from "./rules";

const TODAY = "2027-01-01";
const due = (endDate: string, noticeDays = 90, over: object = {}) =>
  noticeDue({ startDate: "2026-01-01", autoRenew: false, ...over, endDate }, noticeDays, TODAY);

describe("warnings before a contract ends", () => {
  it("come at the notice period and again at 30 days", () => {
    expect(due("2027-04-02")).toBeNull();
    expect(due("2027-04-01")).toBe("first");
    expect(due("2027-02-01")).toBe("first");
    expect(due("2027-01-31")).toBe("last");
    expect(due(TODAY)).toBe("last");
    expect(due("2026-12-31")).toBeNull();
  });

  it("are one when the notice period is 30 days or less", () => {
    expect(due("2027-01-31", 30)).toBe("first");
    expect(due("2027-01-31", 14)).toBeNull();
    expect(due("2027-01-15", 14)).toBe("first");
  });

  it("are not repeated for ever by a contract that renews itself every month or quarter", () => {
    const monthly = { startDate: "2026-12-15", autoRenew: true };
    expect(due("2027-01-15", 90, monthly)).toBeNull();
    expect(due("2027-01-15", 90, { ...monthly, autoRenew: false })).toBe("last");
    const quarterly = { startDate: "2026-12-20", autoRenew: true };
    expect(due("2027-03-20", 90, quarterly)).toBeNull();
    expect(due("2027-01-20", 90, { startDate: "2026-10-20", autoRenew: true })).toBe("last");
    expect(due("2027-03-01", 90, { startDate: "2026-03-01", autoRenew: true })).toBe("first");
  });
});

describe("bands", () => {
  it("meet without a gap", () => {
    const bands = ["2026-12-31", TODAY, "2027-01-31", "2027-02-01", "2027-04-01", "2027-04-02"].map((d) => bandOf(d, 90, TODAY));
    expect(bands).toEqual(["ended", "soon", "soon", "notice", "notice", "later"]);
    expect(bandOf("2027-01-20", 14, TODAY)).toBe("soon");
  });
});

describe("waiting for somebody", () => {
  it("is for a contract that ends within the notice period or has ended, until somebody starts on it", () => {
    const waits = (over: object, stage: Parameters<typeof needsSomebody>[1] = null) =>
      needsSomebody({ endDate: "2027-04-01", autoRenew: false, billingPeriod: "annual", ...over }, stage, 90, TODAY);
    expect(waits({})).toBe(true);
    expect(waits({ endDate: "2026-12-01" })).toBe(true);
    expect(waits({ endDate: "2027-04-02" })).toBe(false);
    expect(waits({ autoRenew: true })).toBe(false);
    expect(waits({ billingPeriod: "one_off" })).toBe(false);
    expect(waits({}, "proposal")).toBe(false);
    expect(waits({}, "lost")).toBe(false);
    expect(waits({}, "won")).toBe(true);
  });
});

describe("lapsing", () => {
  it("waits two weeks after people were told, and for a renewal deal that is still open", () => {
    expect(mayLapse({ toldOn: null, renewalDealStage: null, today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-12-19", renewalDealStage: null, today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-12-18", renewalDealStage: null, today: TODAY })).toBe(true);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "proposal", today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "won", today: TODAY })).toBe(true);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "lost", today: TODAY })).toBe(true);
  });
});

describe("what people are told", () => {
  it("depends on how the renewal deal stands", () => {
    const ended = (stage: Parameters<typeof endedMessage>[1]) => endedMessage("2026-12-31", stage, TODAY);
    expect(ended("proposal")).toBe("It ended on 31 Dec 2026. Its renewal deal is still to be finished.");
    expect(ended("won")).toContain("renewal deal is won, but the contract has not been renewed");
    for (const stage of ["won", "lost", null] as const) expect(ended(stage)).toContain("marked as lapsed on 15 Jan 2027");
    expect(noticeMessage(false, "won")).toContain("Renew the contract");
    expect(noticeMessage(false, "qualified")).toBe("There is already a renewal deal for it.");
    expect(noticeMessage(false, null)).toContain("Nobody has started");
    expect(noticeMessage(true, null)).toContain("now is the time");
  });

  it("only says that a contract renews if it does that by itself", () => {
    const contract = { status: "active", endDate: "2027-06-01", autoRenew: false, billingPeriod: "annual" };
    expect(endWord(contract, TODAY)).toBe("Ends");
    expect(endWord({ ...contract, autoRenew: true }, TODAY)).toBe("Renews");
    expect(endWord({ ...contract, autoRenew: true, billingPeriod: "one_off" }, TODAY)).toBe("Ends");
    expect(endWord({ ...contract, endDate: "2026-12-31" }, TODAY)).toBe("Ended");
    expect(endWord({ ...contract, status: "lapsed" }, TODAY)).toBe("Ended");
  });
});
