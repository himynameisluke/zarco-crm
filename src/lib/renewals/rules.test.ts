import { describe, expect, it } from "vitest";

import { bandOf, mayLapse, noticeDue } from "./rules";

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

describe("lapsing", () => {
  it("waits two weeks after people were told, and for an open renewal deal", () => {
    expect(mayLapse({ toldOn: null, renewalDealStage: null, today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-12-19", renewalDealStage: null, today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-12-18", renewalDealStage: null, today: TODAY })).toBe(true);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "proposal", today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "won", today: TODAY })).toBe(false);
    expect(mayLapse({ toldOn: "2026-10-01", renewalDealStage: "lost", today: TODAY })).toBe(true);
  });
});
