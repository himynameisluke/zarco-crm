import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { takeTurns, type Turn } from "./turns";

/** Runs the lines on a clock of its own, where each piece of work takes `takes` ms. */
async function run(lines: string[][], work: (item: string, at: number) => Turn, { until = 60_000, takes = 100 } = {}) {
  let clock = 0;
  const done: { item: string; at: number }[] = [];
  await takeTurns(
    lines,
    async (item) => {
      done.push({ item, at: clock });
      const turn = work(item, clock);
      clock += takes;
      return turn;
    },
    { until, now: () => clock, pause: async (ms) => void (clock += Math.max(0, ms)) },
  );
  return done;
}
const rest = (ms: number) => () => ({ done: true, restMs: ms });

it("does not let a long line hold up a short one", async () => {
  const long = Array.from({ length: 200 }, (_, i) => `a${i}`);
  const done = await run([long, ["b0", "b1"]], rest(10_000));
  expect(done.slice(0, 4).map((d) => d.item)).toEqual(["a0", "b0", "a1", "b1"]);
  // One every ten seconds each, for a minute.
  expect(done.filter((d) => d.item.startsWith("a"))).toHaveLength(6);
});

it("keeps to the pace of each line", async () => {
  const done = await run([["a0", "a1"], ["b0", "b1", "b2"]], (item) => ({ done: true, restMs: item[0] === "a" ? 10_000 : 500 }));
  const at = (item: string) => done.find((d) => d.item === item)!.at;
  expect(at("a1") - at("a0")).toBeGreaterThanOrEqual(10_000);
  expect(at("b2")).toBeLessThan(at("a1"));
});

it("gives up on one line without giving up on the rest", async () => {
  const done = await run([["a0", "a1"], ["b0", "b1"]], (item) => (item === "a0" ? null : { done: true, restMs: 0 }));
  expect(done.map((d) => d.item)).toEqual(["a0", "b0", "b1"]);
});

it("comes back to somebody who is not done", async () => {
  let asked = 0;
  const done = await run([["a0"]], () => ({ done: ++asked === 2, restMs: 3_000 }));
  expect(done.map((d) => d.at)).toEqual([0, 3_100]);
});

it("starts nothing once the time is up", async () => {
  expect(await run([["a0", "a1"]], rest(10_000), { until: 5_000 })).toHaveLength(1);
  expect(await run([[], ["a0"]], rest(0), { until: 0 })).toHaveLength(0);
});
