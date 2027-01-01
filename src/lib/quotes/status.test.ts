import { describe, expect, it } from "vitest";

import { isPastValidUntil, quoteActions, quoteStatus, QUOTE_STATUSES } from "./status";

const noon = new Date("2026-08-03T12:00:00Z");

describe("isPastValidUntil", () => {
  it("is good all through its last day", () => {
    expect(isPastValidUntil("2026-08-03", noon)).toBe(false);
    expect(isPastValidUntil("2026-08-02", noon)).toBe(true);
    expect(isPastValidUntil("2026-12-31", noon)).toBe(false);
    expect(isPastValidUntil(null, noon)).toBe(false);
  });

  it("goes by the day in the UK, not in UTC", () => {
    const halfPastMidnightInSummer = new Date("2026-08-02T23:30:00Z");
    expect(isPastValidUntil("2026-08-02", halfPastMidnightInSummer)).toBe(true);
    expect(isPastValidUntil("2026-08-03", halfPastMidnightInSummer)).toBe(false);
  });
});

describe("quoteStatus", () => {
  it("says expired only for a quote still waiting for an answer", () => {
    const on = (status: (typeof QUOTE_STATUSES)[number]) => quoteStatus({ status, validUntil: "2026-08-02" }, noon);
    expect(on("sent")).toBe("expired");
    expect(on("viewed")).toBe("expired");
    expect(on("draft")).toBe("draft");
    expect(on("accepted")).toBe("accepted");
    expect(on("declined")).toBe("declined");
  });

  it("leaves a quote with no end date alone", () => {
    expect(quoteStatus({ status: "sent", validUntil: null }, noon)).toBe("sent");
  });
});

describe("quoteActions", () => {
  it("only edits and sends drafts, and never deletes what a client accepted", () => {
    for (const status of QUOTE_STATUSES) {
      const can = quoteActions(status);
      expect(can.edit).toBe(status === "draft");
      expect(can.send).toBe(status === "draft");
      expect(can.share).toBe(status !== "draft");
      expect(can.remove).toBe(status !== "accepted");
    }
    expect(quoteActions("accepted")).toMatchObject({ revise: false, withdraw: false });
  });
});
