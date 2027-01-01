import { describe, expect, it } from "vitest";

import { awaitedChoice, nextRow } from "./choice";

describe("awaitedChoice", () => {
  const is = (typed: string) => (option: string) => option === typed;

  it("takes the one that is exactly what was typed, wherever it is in the list", () => {
    expect(awaitedChoice(["Harbour Lights", "Harbour", "Old Harbour"], is("Harbour"))).toBe("Harbour");
  });
  it("takes the only one", () => expect(awaitedChoice(["Harbour Lights"], is("harb"))).toBe("Harbour Lights"));
  it("leaves the choice to the person when there are several, or several of that name, or none", () => {
    expect(awaitedChoice(["Harbour Lights", "Old Harbour"], is("harb"))).toBeNull();
    expect(awaitedChoice(["Jo Smith", "Jo Smith"], is("Jo Smith"))).toBeNull();
    expect(awaitedChoice([], is("harb"))).toBeNull();
  });
});

describe("nextRow", () => {
  it("runs round at both ends", () => {
    expect([nextRow(0, 3, "ArrowDown"), nextRow(2, 3, "ArrowDown"), nextRow(0, 3, "ArrowUp"), nextRow(2, 3, "ArrowUp")]).toEqual([1, 0, 2, 1]);
  });
  it("starts from nothing marked", () => {
    expect([nextRow(-1, 3, "ArrowDown"), nextRow(-1, 3, "ArrowUp"), nextRow(-1, 0, "ArrowDown")]).toEqual([0, 2, 0]);
  });
});
