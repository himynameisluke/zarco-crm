import { expect, it } from "vitest";

import { percent } from "./percent";

it("never rounds to a claim that is untrue", () => {
  expect(percent(0, 0)).toBe("—");
  expect(percent(0, 50)).toBe("0%");
  expect(percent(1, 1000)).toBe("<1%");
  expect(percent(999, 1000)).toBe("99%");
  expect(percent(12, 50)).toBe("24%");
  expect(percent(50, 50)).toBe("100%");
});
