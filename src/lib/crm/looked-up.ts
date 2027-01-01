import type { CompanyInput } from "./organizations-form";

// A company is looked up by itself soon after it is added, when its edit form
// may well be open. Pure, and small enough for the browser.

/** The boxes that looking a company up can fill. An address goes together. */
const LOOKED_UP = [
  ["domain"],
  ["website"],
  ["industry"],
  ["phone"],
  ["companyNumber"],
  ["linkedinUrl"],
  ["description"],
  ["addressLine", "city", "postcode", "country"],
] as const satisfies readonly (readonly (keyof CompanyInput)[])[];

/** For the edit form: which of those boxes were empty when it was opened. */
export const blankBoxes = (values: Partial<Record<keyof CompanyInput, unknown>>): string =>
  LOOKED_UP.flat().filter((name) => !values[name]).join(",");

/**
 * What to save. A box that was empty and still is says nothing about what has
 * been found since, so it is left out.
 */
export function keepLookedUp(values: CompanyInput, blank: string): Partial<CompanyInput> {
  const wereBlank = new Set(blank.split(","));
  const untouched = LOOKED_UP.filter((boxes) => boxes.every((name) => wereBlank.has(name) && !values[name])).flat();
  return Object.fromEntries(Object.entries(values).filter(([name]) => !untouched.some((u) => u === name)));
}
