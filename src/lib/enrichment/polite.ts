import "server-only";
import { setTimeout as sleep } from "node:timers/promises";

import { rateLimit } from "@/lib/rate-limit";

import { FetchProblem } from "./safe-fetch";

// How often we may ask one host. Counted in the database, because several
// servers may be looking things up at once.

type Limit = { limit: number; windowSeconds: number; /** Wait this long for a turn before giving up. */ patienceMs?: number };

/** Enough to look a company up twice. Nobody's website should notice us. */
const WEBSITE: Limit = { limit: 12, windowSeconds: 600 };

/** Runs `work` if the host has not been asked too often lately. */
export async function politely<T>(host: string, work: () => Promise<T>, limit: Limit = WEBSITE): Promise<T> {
  const giveUpAt = Date.now() + (limit.patienceMs ?? 0);
  for (;;) {
    const { ok, retryAfter } = await rateLimit(`lookup:${host}`, limit);
    if (ok) return work();
    const wait = retryAfter * 1000 + 250;
    if (Date.now() + wait > giveUpAt) {
      const minutes = Math.ceil(retryAfter / 60);
      throw new FetchProblem(
        "busy",
        `We have asked ${host} a lot lately. Try again in ${minutes === 1 ? "a minute" : `${minutes} minutes`}`,
      );
    }
    await sleep(wait);
  }
}
