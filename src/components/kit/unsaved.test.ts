import { describe, expect, it } from "vitest";

import { formText, leavesPage } from "./unsaved";

describe("formText", () => {
  const name = { name: "name", value: "Expo", type: "text" };

  it("changes with what is typed, ticked and chosen", () => {
    const before = formText([name, { name: "track", value: "on", type: "checkbox", checked: true }]);
    expect(formText([{ ...name, value: "Expo 2" }, { name: "track", value: "on", type: "checkbox", checked: true }])).not.toBe(before);
    expect(formText([name, { name: "track", value: "on", type: "checkbox", checked: false }])).not.toBe(before);
    const choices = (...picked: string[]) =>
      formText([{ name: "tags", value: picked[0] ?? "", type: "select-multiple", selectedOptions: picked.map((value) => ({ value })) }]);
    expect(choices("a", "b")).not.toBe(choices("a"));
  });

  it("leaves out what nobody typed", () => {
    expect(
      formText([
        name,
        { name: "version", value: "2026-01-01", type: "hidden" },
        { name: "decision", value: "allow", type: "submit" },
        { name: "", value: "searching", type: "text" },
        { name: "occurredAt", value: "", type: "datetime-local" },
        { name: "kind", value: "call", type: "hidden", dataset: { unsaved: "ignore" } },
      ]),
    ).toBe(formText([name]));
  });

  it("does not mix up one box's text with the next", () => {
    expect(formText([{ name: "a", value: "1" }, { name: "b", value: "" }])).not.toBe(formText([{ name: "a", value: "1\",\"b=" }]));
  });
});

describe("leavesPage", () => {
  const here = "https://crm.test/deals/new?stage=lead";
  const link = (href: string, more = {}) => ({ href, target: "", download: "", ...more });

  it("is another address in the CRM", () => {
    expect(leavesPage(link("https://crm.test/contacts"), here)).toBe(true);
    expect(leavesPage(link("https://crm.test/deals/new"), here)).toBe(true);
  });

  it("is not a place on this page, a new tab, a download, a phone number or another site", () => {
    expect(leavesPage(link(`${here}#notes`), here)).toBe(false);
    expect(leavesPage(link("https://crm.test/contacts", { target: "_blank" }), here)).toBe(false);
    expect(leavesPage(link("https://crm.test/deals/export", { download: "deals.csv" }), here)).toBe(false);
    expect(leavesPage(link("tel:+441134960000"), here)).toBe(false);
    expect(leavesPage(link("https://other.test/"), here)).toBe(false);
  });
});
