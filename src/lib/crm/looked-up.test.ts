import { describe, expect, test } from "vitest";

import { blankBoxes, keepLookedUp } from "./looked-up";
import type { CompanyInput } from "./organizations-form";

const typed = (values: Partial<CompanyInput>) =>
  ({
    name: "Acme", domain: "acme.test", phone: null, industry: null, addressLine: null, city: null, postcode: null, country: null, notes: null,
    ...values,
  }) as CompanyInput;
const opened = { domain: "acme.test", industry: "Marine" };

describe("keepLookedUp", () => {
  test("leaves out a box that was empty and still is, because a look-up may have filled it", () => {
    const saved = keepLookedUp(typed({ notes: "Met at the expo" }), blankBoxes(opened));
    expect(saved).toEqual({ name: "Acme", domain: "acme.test", industry: null, notes: "Met at the expo" });
  });
  test("saves what was typed, and what was emptied", () => {
    const saved = keepLookedUp(typed({ phone: "0114 496 0000" }), blankBoxes(opened));
    expect(saved).toMatchObject({ phone: "0114 496 0000", industry: null });
  });
  test("saves the whole address when any of it was typed, so two are never mixed", () => {
    expect(keepLookedUp(typed({ city: "Leeds" }), blankBoxes(opened))).toMatchObject({
      addressLine: null, city: "Leeds", postcode: null, country: null,
    });
  });
  test("saves everything when the form does not say what was empty", () => {
    expect(keepLookedUp(typed({}), "")).toEqual(typed({}));
  });
});
