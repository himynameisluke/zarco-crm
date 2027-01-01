import { describe, expect, it } from "vitest";

import { companyDetailsSchema } from "./schema";

const form = {
  name: "Zarco",
  legalName: "",
  companyNumber: "",
  vatNumber: "",
  registeredAddress: "",
  website: "",
  quoteTerms: "",
  quoteValidDays: "30",
  defaultTaxPercent: "20",
  staleDealDays: "14",
  renewalNoticeDays: "90",
};
const errorFor = (over: Partial<typeof form>) =>
  companyDetailsSchema.safeParse({ ...form, ...over }).error?.issues[0]?.path[0];

describe("companyDetailsSchema", () => {
  it("stores empty fields as empty text and numbers as numbers", () => {
    expect(companyDetailsSchema.parse(form)).toMatchObject({ legalName: "", website: "", quoteValidDays: 30, defaultTaxPercent: 20 });
  });

  it("tidies what people type", () => {
    const saved = companyDetailsSchema.parse({ ...form, legalName: "  O’Neil & <Sons> Ltd ", website: "zarco.test", defaultTaxPercent: "17.5" });
    expect(saved).toMatchObject({ legalName: "O’Neil & <Sons> Ltd", website: "https://zarco.test", defaultTaxPercent: 17.5 });
  });

  it("refuses what would break a quote", () => {
    expect(errorFor({ name: "  " })).toBe("name");
    expect(errorFor({ defaultTaxPercent: "101" })).toBe("defaultTaxPercent");
    expect(errorFor({ defaultTaxPercent: "" })).toBe("defaultTaxPercent");
    expect(errorFor({ defaultTaxPercent: "-5" })).toBe("defaultTaxPercent");
    expect(errorFor({ quoteValidDays: "0" })).toBe("quoteValidDays");
    expect(errorFor({ staleDealDays: "1.5" })).toBe("staleDealDays");
    expect(errorFor({ website: "javascript:alert(1)" })).toBe("website");
  });
});
