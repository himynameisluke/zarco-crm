import { describe, expect, it } from "vitest";

import { scoreContact, type ScoreSignals } from "./score";

const NOW = new Date("2027-03-01T12:00:00Z");
const nothing: ScoreSignals = {
  lastReplyAt: null,
  opened: 0,
  clicked: 0,
  calls: 0,
  meetings: 0,
  openDeals: 0,
  lateDeals: 0,
  wonDeals: 0,
  has: { email: false, phone: false, company: false, title: false },
};
const score = (signals: Partial<ScoreSignals>) => scoreContact({ ...nothing, ...signals }, NOW);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("scoreContact", () => {
  it("runs from 0 to 100", () => {
    expect(score({}).score).toBe(0);
    const best = score({
      lastReplyAt: NOW,
      opened: 500,
      clicked: 500,
      calls: 50,
      meetings: 50,
      openDeals: 9,
      lateDeals: 9,
      wonDeals: 9,
      has: { email: true, phone: true, company: true, title: true },
    });
    expect(best.score).toBe(100);
    expect(best.parts.every((p) => p.points === p.max)).toBe(true);
  });

  it("adds up to what it explains", () => {
    const result = score({ lastReplyAt: daysAgo(20), opened: 2, calls: 1, openDeals: 1, has: { ...nothing.has, email: true } });
    expect(result.parts.map((p) => p.points)).toEqual([20, 8, 6, 14, 4]);
    expect(result.score).toBe(52);
  });

  it("cools off as a reply gets older", () => {
    const points = [0, 14, 15, 30, 31, 90, 91].map((d) => score({ lastReplyAt: daysAgo(d) }).score);
    expect(points).toEqual([30, 30, 20, 20, 10, 10, 0]);
    // A reply stamped slightly ahead of our clock counts as today.
    expect(score({ lastReplyAt: daysAgo(-1) }).score).toBe(30);
  });

  it("says why in plain words", () => {
    const { parts } = score({ lastReplyAt: daysAgo(1), opened: 1, clicked: 1, meetings: 2, wonDeals: 1, has: { ...nothing.has, email: true, phone: true } });
    expect(parts.map((p) => p.reason)).toEqual([
      "Last replied 1 day ago",
      "Opened 1 and clicked in 1 of our emails in 30 days",
      "2 meetings in 60 days",
      "1 deal won, none open",
      "Missing company and job title",
    ]);
  });
});
