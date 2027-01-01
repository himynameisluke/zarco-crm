import { describe, expect, it } from "vitest";

import { addDays, addMonths, inDays, nextTerm, rollForward, termLabel } from "./dates";

const next = (start: string, end: string) => {
  const term = nextTerm({ start, end });
  return `${term.start} to ${term.end}`;
};
/** The end dates of the next few terms. */
const ends = (start: string, end: string, count: number) => {
  let term = { start, end };
  return Array.from({ length: count }, () => (term = nextTerm(term)).end);
};

describe("the next term", () => {
  it("is as long as the last one, whichever way the year was written", () => {
    expect(next("2026-01-01", "2027-01-01")).toBe("2027-01-01 to 2028-01-01");
    expect(next("2026-01-01", "2026-12-31")).toBe("2027-01-01 to 2027-12-31");
    expect(next("2026-04-15", "2026-07-15")).toBe("2026-07-15 to 2026-10-15");
    expect(next("2026-04-15", "2026-07-14")).toBe("2026-07-15 to 2026-10-14");
  });

  it("keeps a monthly contract on the 31st", () => {
    expect(ends("2027-01-31", "2027-02-28", 5)).toEqual(["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31"]);
    expect(ends("2027-12-31", "2028-01-31", 2)).toEqual(["2028-02-29", "2028-03-31"]);
  });

  it("keeps a monthly contract on the 30th", () => {
    expect(ends("2027-01-30", "2027-02-28", 3)).toEqual(["2027-03-30", "2027-04-30", "2027-05-30"]);
  });

  it("keeps quarters on the last day", () => {
    expect(ends("2026-09-30", "2026-12-31", 3)).toEqual(["2027-03-31", "2027-06-30", "2027-09-30"]);
  });

  it("copes with leap years", () => {
    expect(next("2027-02-28", "2028-02-28")).toBe("2028-02-28 to 2029-02-28");
    expect(next("2028-02-29", "2029-02-28")).toBe("2029-02-28 to 2030-02-28");
    expect(next("2027-03-01", "2028-02-29")).toBe("2028-03-01 to 2029-02-28");
    expect(ends("2028-02-29", "2029-02-28", 4).at(-1)).toBe("2033-02-28");
  });

  it("counts days when it is not whole months, and never stands still", () => {
    expect(next("2027-01-01", "2027-02-15")).toBe("2027-02-15 to 2027-04-01");
    expect(next("2027-01-01", "2027-01-01")).toBe("2027-01-01 to 2027-01-02");
  });
});

describe("rolling forward", () => {
  it("leaves a term that covers today alone, including on its last day", () => {
    const term = { start: "2026-01-31", end: "2027-01-31" };
    expect(rollForward(term, "2027-01-31")).toEqual({ ...term, terms: 0 });
    expect(rollForward(term, "2027-02-01")).toEqual({ start: "2027-01-31", end: "2028-01-31", terms: 1 });
  });

  it("catches up over several missed terms", () => {
    expect(rollForward({ start: "2026-01-31", end: "2026-02-28" }, "2026-06-15")).toEqual({ start: "2026-05-31", end: "2026-06-30", terms: 4 });
    expect(rollForward({ start: "2020-02-29", end: "2021-02-28" }, "2027-01-01")).toMatchObject({ end: "2027-02-28", terms: 6 });
  });
});

describe("helpers", () => {
  it("adds months without spilling into the next one", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonths("2027-12-15", 1)).toBe("2028-01-15");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("names a term", () => {
    expect(termLabel("2026-01-01", "2027-01-01")).toBe("1 year");
    expect(termLabel("2026-01-01", "2026-12-31")).toBe("1 year");
    expect(termLabel("2027-01-31", "2027-02-28")).toBe("1 month");
    expect(termLabel("2027-01-01", "2027-02-15")).toBe("45 days");
  });
});

it("says how far off a day is", () => {
  expect([0, 1, 24, -1, -9].map(inDays)).toEqual(["Today", "Tomorrow", "In 24 days", "Yesterday", "9 days ago"]);
});
