import { expect, it } from "vitest";

import { isWrittenByPerson } from "./notes";

const entry = (type: string, title: string | null, metadata = {}) => ({ type, title, metadata });

it("keeps what people write, calls and meetings included", () => {
  for (const type of ["note", "call", "meeting", "email"]) {
    expect(isWrittenByPerson(entry(type, "Spoke to Dana")), type).toBe(true);
  }
  expect(isWrittenByPerson(entry("note", null))).toBe(true);
  expect(isWrittenByPerson(entry("note", "Task created by mistake"))).toBe(true);
});

it("leaves out what the CRM logs, old entries included", () => {
  expect(isWrittenByPerson(entry("note", "Task added: Kick-off", { kind: "task_added" }))).toBe(false);
  expect(isWrittenByPerson(entry("status_change", "Status changed"))).toBe(false);
  for (const title of ["Project created", "Owner changed", "Task created: Kick-off", "Link added: Plan"]) {
    expect(isWrittenByPerson(entry("note", title)), title).toBe(false);
  }
});
