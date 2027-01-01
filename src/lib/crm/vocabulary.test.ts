import { describe, expect, it } from "vitest";

import { COMPANY_KINDS, isTerm, normaliseTags, term } from "./vocabulary";

describe("vocabulary", () => {
  it("labels known values and passes unknown ones through", () => {
    expect(term(COMPANY_KINDS, "former").label).toBe("Former customer");
    expect(term(COMPANY_KINDS, "reseller").label).toBe("reseller");
    expect(term(COMPANY_KINDS, null).label).toBe("—");
    expect(isTerm(COMPANY_KINDS, "customer")).toBe(true);
    expect(isTerm(COMPANY_KINDS, "nope")).toBe(false);
  });

  it("normalises tags", () => {
    expect(normaliseTags(" MSP, msp,  Fin  Tech ,,")).toEqual(["msp", "fin tech"]);
    expect(normaliseTags(null)).toEqual([]);
    expect(normaliseTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20);
  });
});
