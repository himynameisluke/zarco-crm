import type { EmailAddress } from "@/lib/db/schema";

import { cleanAddress, companyDomains, domainOf, isFreeMail, isMachineAddress } from "./addresses";

// Whether an email is any of the CRM's business, and whose. Pure: the caller
// looks up the people and companies. The rule, which protects everyone's
// private mail: a message is kept only if somebody outside Zarco on it is a
// contact, or works at a company we have. Mail between colleagues never is.

export type KnownContact = { id: string; email: string; organizationId: string | null };
export type KnownCompany = { id: string; domain: string };

/** Who counts as one of us: every mailbox and login, and the domains they are at. */
export type Us = { addresses: ReadonlySet<string>; domains: ReadonlySet<string> };

export function makeUs(addresses: readonly (string | null)[], domains: readonly (string | null)[] = []): Us {
  const ours = addresses.filter((a): a is string => Boolean(a)).map(cleanAddress);
  const all = [...ours.map(domainOf), ...domains.filter((d): d is string => Boolean(d)).map((d) => d.toLowerCase())];
  return {
    addresses: new Set(ours),
    // A colleague with a gmail address does not make all of gmail ours.
    domains: new Set(all.filter((d) => d.includes(".") && !isFreeMail(d))),
  };
}

export const isUs = (us: Us, email: string) =>
  us.addresses.has(cleanAddress(email)) || us.domains.has(domainOf(email));

type Parties = { from: EmailAddress; to: EmailAddress[]; cc: EmailAddress[]; bcc?: EmailAddress[] };

/** Everyone on a message who is not one of us, in order of how much it is theirs. */
export function outsiders(message: Parties, us: Us): EmailAddress[] {
  const seen = new Set<string>();
  return [message.from, ...message.to, ...message.cc, ...(message.bcc ?? [])].filter((p) => {
    const email = cleanAddress(p.email);
    if (!email || seen.has(email) || isUs(us, email)) return false;
    seen.add(email);
    return true;
  });
}

export type Match = {
  /** "in" from outside, "out" from any of us: a colleague's answer is an answer. */
  direction: "in" | "out";
  contactId: string | null;
  organizationId: string | null;
  /** Every contact on the message, the main one first. */
  contactIds: string[];
};

export type Directory = {
  contactFor: (email: string) => KnownContact | undefined;
  companyFor: (email: string) => KnownCompany | undefined;
};

export function makeDirectory(contacts: readonly KnownContact[], companies: readonly KnownCompany[]): Directory {
  const byEmail = new Map<string, KnownContact>();
  // The first wins, so give the better of two duplicates first.
  for (const c of contacts) {
    const email = cleanAddress(c.email);
    if (!byEmail.has(email)) byEmail.set(email, c);
  }
  const byDomain = new Map<string, KnownCompany>();
  for (const c of companies) if (!byDomain.has(c.domain)) byDomain.set(c.domain, c);
  return {
    contactFor: (email) => byEmail.get(cleanAddress(email)),
    companyFor: (email) => {
      for (const domain of companyDomains(domainOf(email))) {
        const company = byDomain.get(domain);
        if (company) return company;
      }
      return undefined;
    },
  };
}

/** Whose message this is, or null if it is not for the CRM. */
export function matchMessage(message: Parties, us: Us, directory: Directory): Match | null {
  const others = outsiders(message, us);
  const contacts = others.flatMap((p) => directory.contactFor(p.email) ?? []);
  const company = others.map((p) => directory.companyFor(p.email)).find(Boolean);
  if (contacts.length === 0 && !company) return null;
  return {
    direction: isUs(us, message.from.email) ? "out" : "in",
    contactId: contacts[0]?.id ?? null,
    organizationId: contacts[0]?.organizationId ?? company?.id ?? null,
    contactIds: contacts.map((c) => c.id),
  };
}

const TOO_MANY = 10;

/**
 * People on a message who might be worth adding: whoever wrote to us, or those
 * we wrote to. Not when it went to a crowd, and not addresses nobody reads.
 */
export function strangers(message: Parties, us: Us, directory: Directory): EmailAddress[] {
  const outward = isUs(us, message.from.email);
  const candidates = outward ? outsiders({ ...message, bcc: [] }, us) : [message.from];
  if (candidates.length > TOO_MANY) return [];
  return candidates.filter((p) => !directory.contactFor(p.email) && !isMachineAddress(p.email));
}
