import { rateLimit } from "./rate-limit";

// How often somebody may try to get into an account. What counts is who is
// asking and for which account together, so that one person's mistakes are
// nobody else's problem. Each caller also has a limit over all accounts, and
// each account a high one over all callers.

export type Attempt = {
  /** What is being tried, such as "sign-in". */
  name: string;
  /** A hash of the address, so that the counters hold no addresses. */
  account: string;
  ip: string;
};

type Limits = { perPerson: number; perIp: number; perAccount: number; windowSeconds: number };
type Count = typeof rateLimit;

export const personKey = ({ name, account, ip }: Attempt) => `${name}:${account}:${ip}`;

export async function limitAttempts(who: Attempt, limits: Limits, count: Count = rateLimit): ReturnType<Count> {
  const { windowSeconds } = limits;
  const [forPerson, forIp] = await Promise.all([
    count(personKey(who), { limit: limits.perPerson, windowSeconds }),
    count(`${who.name}-ip:${who.ip}`, { limit: limits.perIp, windowSeconds }),
  ]);
  if (!forPerson.ok) return forPerson;
  if (!forIp.ok) return forIp;
  // Last, and only for those who got this far: an attempt that was refused does not use up the account's share.
  return count(`${who.name}-account:${who.account}`, { limit: limits.perAccount, windowSeconds });
}
