import { expect, it } from "vitest";

import { openWork } from "./open-work";

it("says what is left as people would", () => {
  expect(openWork({ tasks: 0, milestones: 0, blockers: 0 })).toBeNull();
  expect(openWork({ tasks: 1, milestones: 0, blockers: 0 })).toBe("1 open task");
  expect(openWork({ tasks: 19, milestones: 0, blockers: 1 })).toBe("19 open tasks and 1 open blocker");
  expect(openWork({ tasks: 3, milestones: 1, blockers: 2 })).toBe(
    "3 open tasks, 1 open milestone and 2 open blockers",
  );
});
