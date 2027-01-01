import { describe, expect, test } from "vitest";

import { planStage, stageEntryTitle } from "./transition";

const TODAY = "2027-01-31";
const open = { stage: "proposal", closeDate: "2027-03-19", expectedCloseDate: null } as const;

function values(...args: Parameters<typeof planStage>) {
  const plan = planStage(...args);
  if (plan.error !== undefined) throw new Error(plan.error);
  return plan.values;
}

describe("planStage", () => {
  test("closing uses the date given and keeps the expected one", () => {
    expect(values(open, { to: "won", closeDate: "2026-12-18" }, TODAY)).toEqual({
      stage: "won",
      closeDate: "2026-12-18",
      expectedCloseDate: "2027-03-19",
      lostReason: null,
    });
  });

  test("closing with no date means today", () => {
    expect(values(open, { to: "won" }, TODAY).closeDate).toBe(TODAY);
    expect(values(open, { to: "lost", closeDate: null }, TODAY).closeDate).toBe(TODAY);
  });

  test("a deal cannot have closed tomorrow", () => {
    expect(planStage(open, { to: "won", closeDate: "2027-02-01" }, TODAY).error).toMatch(/future/);
  });

  test("closing then reopening gives back the expected date", () => {
    const won = values(open, { to: "won" }, TODAY);
    expect(values(won, { to: "negotiation" }, TODAY)).toEqual({
      stage: "negotiation",
      closeDate: "2027-03-19",
      expectedCloseDate: null,
      lostReason: null,
    });
  });

  test("correcting won to lost does not mistake the closing date for the expected one", () => {
    const won = values(open, { to: "won", closeDate: "2027-01-05" }, TODAY);
    const lost = values(won, { to: "lost", closeDate: "2027-01-05", lostReason: " Price " }, TODAY);
    expect(lost).toEqual({
      stage: "lost",
      closeDate: "2027-01-05",
      expectedCloseDate: "2027-03-19",
      lostReason: "Price",
    });
  });

  test("moving between open stages leaves the date alone unless one is given", () => {
    expect(values(open, { to: "lead" }, TODAY).closeDate).toBe("2027-03-19");
    expect(values(open, { to: "lead", closeDate: null }, TODAY).closeDate).toBeNull();
    expect(values(open, { to: "lead", closeDate: "2027-05-01" }, TODAY).closeDate).toBe("2027-05-01");
  });

  test("a reason is only kept on a lost deal", () => {
    expect(values(open, { to: "won", lostReason: "Price" }, TODAY).lostReason).toBeNull();
    expect(values(open, { to: "lost", lostReason: "  " }, TODAY).lostReason).toBeNull();
  });

  test("a new deal can arrive already won, or with no date at all", () => {
    expect(values(null, { to: "won", closeDate: "2026-11-02" }, TODAY)).toMatchObject({
      closeDate: "2026-11-02",
      expectedCloseDate: null,
    });
    expect(values(null, { to: "lead" }, TODAY).closeDate).toBeNull();
  });

  test("titles read as sentences", () => {
    expect(stageEntryTitle("proposal", "won")).toBe("Moved from Proposal to Won");
    expect(stageEntryTitle(null, "lost")).toBe("Added as Lost");
  });
});
