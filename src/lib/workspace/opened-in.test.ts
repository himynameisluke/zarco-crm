import { describe, expect, it } from "vitest";

import { isFromAnotherWorkspace, OPENED_IN_HEADER } from "./opened-in";

const from = (values: Record<string, string>) => isFromAnotherWorkspace(new Headers(values), "a");

describe("isFromAnotherWorkspace", () => {
  it("lets a page save into the workspace it shows, and into no other", () => {
    expect(from({ "next-action": "1", [OPENED_IN_HEADER]: "a" })).toBe(false);
    expect(from({ "next-action": "1", [OPENED_IN_HEADER]: "b" })).toBe(true);
  });

  it("leaves pages, and actions that do not say, alone", () => {
    expect(from({ [OPENED_IN_HEADER]: "b" })).toBe(false);
    expect(from({ "next-action": "1" })).toBe(false);
  });
});
