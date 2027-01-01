import { describe, expect, it } from "vitest";

import { fieldLabel, readableFields } from "./readable";

const value = (before: Record<string, unknown>) => readableFields(before)[0]?.value;

describe("readableFields", () => {
  it("leaves out what was empty", () => {
    expect(readableFields({ a: null, b: "", c: [], d: undefined })).toEqual([]);
    expect(readableFields({})).toEqual([]);
  });

  it("writes values as people would", () => {
    expect(value({ valuePence: 123450 })).toBe("£1,234.50");
    expect(value({ isPrimary: false })).toBe("No");
    expect(value({ count: 0 })).toBe("0");
    expect(value({ createdAt: "2026-07-01T23:30:00.000Z" })).toMatch(/^Thu,? 2 Jul/);
    expect(value({ notes: `<b>"quoted"</b>` })).toBe(`<b>"quoted"</b>`);
  });

  it("never shows a secret, however deep", () => {
    expect(value({ publicToken: "abc" })).toBe("(not shown)");
    expect(value({ quote: { publicToken: "abc", number: "Q-1" } })).not.toContain("abc");
    expect(value({ tokensEnc: "abc" })).toBe("(not shown)");
  });
});

describe("fieldLabel", () => {
  it("splits names into words", () => {
    expect(fieldLabel("primaryContactId")).toBe("Primary contact id");
    expect(fieldLabel("created_at")).toBe("Created at");
  });
});
