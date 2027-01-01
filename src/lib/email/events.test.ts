import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { tellingWords } from "./events";

it("does not say that somebody read an email because a picture in it was fetched", () => {
  const { title, note } = tellingWords("open", "Jo Client", false);
  expect(title).toBe("Your email to Jo Client was opened");
  expect(note).toMatch(/estimate/);
});

it("does not say who, when several people got the same copy", () => {
  expect(tellingWords("open", "Jo Client", true).title).toBe("Your email to Jo Client and others was opened");
  expect(tellingWords("click", "Jo Client", true).title).toBe("Somebody clicked a link in your email to Jo Client and others");
  expect(tellingWords("click", "Jo Client", false).title).toBe("Jo Client clicked a link in your email");
});

it("is certain about answers and bounces", () => {
  expect(tellingWords("replied", "Jo Client", true)).toEqual({ title: "Jo Client replied" });
  expect(tellingWords("bounced", "Jo Client", false).note).toBeUndefined();
});
