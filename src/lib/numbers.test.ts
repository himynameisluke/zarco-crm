import { describe, expect, it } from "vitest";

import { plainAmount, plainNumber, readPercent } from "./numbers";

const each = <T>(read: (text: string) => T, expected: Record<string, T>) => {
  for (const [typed, value] of Object.entries(expected)) expect([typed, read(typed)]).toEqual([typed, value]);
};
/** Each of these could mean two things, or has its thousands in the wrong places. */
const AMBIGUOUS = ["12,50", "12,5", "1,5", "1234,50", "1.250,50", "1,2500", "12,50.00", "1,250 000", "12 50", ",5", "1,", "1,250,5", "1,25,000"];

describe("numbers as people type them", () => {
  it("are read with commas between thousands and a full stop for decimals", () => {
    each(plainNumber, { "1250.5": "1250.5", "1,250": "1250", "1,250.50": "1250.50", "1,234,567.89": "1234567.89", "1 250": "1250", "1\u00a0250": "1250", ".5": ".5", "3.": "3.", " 0 ": "0" });
    each(plainAmount, { "£1,250.50": "1250.50", "£ 99": "99", "1250 €": "1250", "$5": "5", "250": "250" });
  });

  it("are refused when they could be read two ways, rather than guessed at", () => {
    for (const typed of AMBIGUOUS) expect([typed, plainNumber(typed), plainAmount(`£${typed}`)]).toEqual([typed, null, null]);
  });

  it("are refused when they are not numbers", () => {
    for (const typed of ["", " ", "£", ".", "abc", "1e9", "-5", "1.2.3"]) expect([typed, plainNumber(typed)]).toEqual([typed, null]);
    expect(plainNumber("£5")).toBeNull();
  });

  it("are percentages from 0 to 100", () => {
    each(readPercent, { "20": 20, "17.5": 17.5, "17.5%": 17.5, "0": 0, "100": 100, "100.01": null, "17,5": null, "1,7": null, "17.555": null, "": null, "-5": null });
  });
});
