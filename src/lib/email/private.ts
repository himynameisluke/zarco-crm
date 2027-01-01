import type { EmailAddress } from "@/lib/db/schema";

import { cleanAddress, companyDomains, domainFromWebsite, domainOf, isAddress, isFreeMail } from "./addresses";
import { isUs, type Us } from "./matching";

// What the owner of a mailbox keeps out of the CRM: an address such as
// "jo@example.com", or a domain such as "example.com" with everything under it.
// Pure. What follows from it is in private-mail.ts.

/** More than anybody needs, and few enough to check every email against. */
export const MOST_PRIVATE = 200;

/** One entry from what somebody typed. Nothing that would also shut out colleagues or a whole country. */
export function readPrivateEntry(text: string, us: Us): { entry: string } | { error: string } {
  const typed = text.trim().toLowerCase();
  if (isAddress(typed)) {
    return isUs(us, typed) ? { error: "That is one of us. Email between colleagues never comes into the CRM." } : { entry: typed };
  }
  const domain = typed.includes("@") && !typed.startsWith("@") ? null : domainFromWebsite(typed.replace(/^@/, ""));
  if (!domain || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(domain)) {
    return { error: "Enter an address like jo@example.com, or a domain like example.com" };
  }
  if (us.domains.has(domain) || [...us.addresses].some((a) => isUnder(domainOf(a), domain))) {
    return { error: "We use that domain ourselves, so add the addresses one by one." };
  }
  if (!isFreeMail(domain) && companyDomains(domain).length === 0) {
    return { error: "Too many people share that ending. Add the whole domain, like example.co.uk" };
  }
  return { entry: domain };
}

const isUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Whether the list covers an address, by itself or through its domain. */
export function isPrivate(list: readonly string[], email: string): boolean {
  const address = cleanAddress(email);
  const host = domainOf(address);
  return list.some((entry) => (entry.includes("@") ? entry === address : isUnder(host, entry)));
}

type Parties = { from: EmailAddress; to: EmailAddress[]; cc: EmailAddress[]; bcc?: EmailAddress[] };

/** Whether anybody on a message is private. One is enough to keep all of it out. */
export const hasPrivate = (list: readonly string[], m: Parties): boolean =>
  list.length > 0 && [m.from, ...m.to, ...m.cc, ...(m.bcc ?? [])].some((p) => isPrivate(list, p.email));

/** What can be kept private about somebody: their address, and their domain unless it is open to anyone. */
export function privateChoices(email: string): string[] {
  const address = cleanAddress(email);
  const domain = companyDomains(domainOf(address)).at(-1);
  return domain ? [address, domain] : [address];
}
