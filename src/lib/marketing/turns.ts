import { sleep } from "./pacing";

// Several lines of people waiting for an email, each with its own pace: one for
// every mailbox, one for Resend. Taken in turn, so that a mailbox with hundreds
// waiting does not hold up the others while it rests between two emails.

/**
 * What came of one piece of work: whether it is finished with or should come
 * round again, and how long its line has to rest. Null if nothing more can be
 * done for that line now.
 */
export type Turn = { done: boolean; restMs: number } | null;

/** Works through the lines until they are empty or the time is up. Always the line that may go soonest. */
export async function takeTurns<T>(
  lines: T[][],
  work: (item: T) => Promise<Turn>,
  { until, now = Date.now, pause = sleep }: { until: number; now?: () => number; pause?: (ms: number) => Promise<void> },
): Promise<void> {
  let waiting = lines.filter((items) => items.length > 0).map((items) => ({ items: [...items], readyAt: 0 }));
  while (waiting.length > 0) {
    const next = waiting.reduce((a, b) => (b.readyAt < a.readyAt ? b : a));
    const startsAt = Math.max(now(), next.readyAt);
    if (startsAt >= until) return;
    await pause(startsAt - now());
    const turn = await work(next.items[0]);
    if (turn?.done) next.items.shift();
    next.readyAt = now() + (turn?.restMs ?? 0);
    if (!turn || next.items.length === 0) waiting = waiting.filter((line) => line !== next);
  }
}
