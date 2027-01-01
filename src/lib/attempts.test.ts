import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./rate-limit", () => ({ rateLimit: vi.fn() }));

import { limitAttempts, personKey } from "./attempts";

const limits = { perPerson: 3, perIp: 5, perAccount: 7, windowSeconds: 60 };

/** Counts in memory, and tries `times` times to get into an account from one place. */
function counters() {
  const counts = new Map<string, number>();
  const count = async (key: string, { limit }: { limit: number }) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { ok: counts.get(key)! <= limit, retryAfter: 1 };
  };
  const attempt = (account: string, ip: string) => limitAttempts({ name: "sign-in", account, ip }, limits, count);
  const attempts = async (account: string, ip: string, times: number) => {
    const allowed: boolean[] = [];
    for (let i = 0; i < times; i++) allowed.push((await attempt(account, ip)).ok);
    return allowed.filter(Boolean).length;
  };
  return { counts, attempts };
}

describe("limitAttempts", () => {
  it("stops a person without stopping anybody else at the same account", async () => {
    const { attempts } = counters();
    expect(await attempts("alex", "1.1.1.1", 50)).toBe(3);
    expect(await attempts("alex", "2.2.2.2", 3)).toBe(3);
  });

  it("stops a person who goes from account to account", async () => {
    const { attempts } = counters();
    expect(await attempts("a", "1.1.1.1", 3)).toBe(3);
    expect(await attempts("b", "1.1.1.1", 3)).toBe(2);
  });

  it("stops everybody at an account in the end", async () => {
    const { attempts } = counters();
    let allowed = 0;
    for (let i = 0; i < 10; i++) allowed += await attempts("alex", `10.0.0.${i}`, 2);
    expect(allowed).toBe(7);
  });

  it("keeps a counter of its own for each person and account, which is the one to clear", async () => {
    const { attempts, counts } = counters();
    await attempts("alex", "1.1.1.1", 1);
    expect(counts.has(personKey({ name: "sign-in", account: "alex", ip: "1.1.1.1" }))).toBe(true);
  });
});
