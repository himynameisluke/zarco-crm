import { FREE_MAIL_DOMAINS } from "./free-mail";

// Which company in the CRM a licensing account belongs to. Getting this wrong
// puts one customer's invoices on another's page, so the sync only links when
// there is no doubt. Everything else is a suggestion for a person.

export type Company = { id: string; name: string; domain: string | null };

/** "https://www.Acme.co.uk/about" and "jo@acme.co.uk" both as "acme.co.uk". */
export function bareDomain(value: string | null | undefined): string | null {
  const text = value?.trim().toLowerCase();
  if (!text) return null;
  const host = text
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .split(/[/?#]/)[0]
    .split("@")
    .at(-1)!
    .split(":")[0]
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return host.includes(".") ? host : null;
}

/** The company's own domain behind an email address, or null for Gmail and the like. */
export function workDomain(email: string | null | undefined): string | null {
  const domain = email?.includes("@") ? bareDomain(email) : null;
  return domain && !FREE_MAIL_DOMAINS.has(domain) ? domain : null;
}

const sameName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

export type CompanyIndex = { byDomain: Map<string, string[]>; byName: Map<string, string[]> };

export function indexCompanies(companies: Company[]): CompanyIndex {
  const index: CompanyIndex = { byDomain: new Map(), byName: new Map() };
  const add = (map: Map<string, string[]>, key: string | null, id: string) => {
    if (key) map.set(key, [...(map.get(key) ?? []), id]);
  };
  for (const c of companies) {
    add(index.byDomain, bareDomain(c.domain), c.id);
    add(index.byName, sameName(c.name), c.id);
  }
  return index;
}

type AccountToMatch = {
  name: string;
  billingEmail: string | null;
  /** Of the MSP it belongs to. An MSP often pays for its customers, so its own address says nothing about them. */
  parentBillingEmail?: string | null;
};

/** The one company this can only be, or null when there is any doubt. */
export function certainMatch(account: AccountToMatch, index: CompanyIndex): string | null {
  const domain = workDomain(account.billingEmail);
  const paidByParent = domain !== null && domain === workDomain(account.parentBillingEmail);
  const byDomain = domain && !paidByParent ? (index.byDomain.get(domain) ?? []) : [];
  const byName = index.byName.get(sameName(account.name)) ?? [];

  if (byDomain.length === 1) {
    // The name points squarely at somebody else: a person should look.
    return byName.length === 1 && byName[0] !== byDomain[0] ? null : byDomain[0];
  }
  if (byDomain.length > 1) {
    const both = byDomain.filter((id) => byName.includes(id));
    return both.length === 1 ? both[0] : null;
  }
  return byName.length === 1 ? byName[0] : null;
}

const NOISE = new Set(["ltd", "limited", "llp", "plc", "inc", "llc", "the", "and", "group", "holdings", "uk", "co", "company"]);

function nameWords(name: string): Set<string> {
  const words = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/);
  return new Set(words.filter((w) => w.length > 1 && !NOISE.has(w)));
}

export type Suggestion = { id: string; name: string; why: string };

/**
 * The likeliest companies, best first. `contactCompanyId` is the company of the
 * contact whose address the bills go to, if there is one.
 */
export function suggestCompanies(
  account: AccountToMatch & { contactCompanyId?: string | null },
  companies: Company[],
  limit = 3,
): Suggestion[] {
  const domain = workDomain(account.billingEmail);
  const words = nameWords(account.name);
  return companies
    .map((c) => {
      const theirs = nameWords(c.name);
      const shared = [...words].filter((w) => theirs.has(w)).length;
      const likeness = shared / Math.max(1, new Set([...words, ...theirs]).size);
      const options: [score: number, why: string][] = [
        [domain !== null && bareDomain(c.domain) === domain ? 3 : 0, "Same web address as the billing email"],
        [c.id === account.contactCompanyId ? 2 : 0, "The billing contact works here"],
        [likeness >= 0.34 ? 1 + likeness : 0, likeness === 1 ? "Same name" : "Similar name"],
      ];
      const [score, why] = options.sort((a, b) => b[0] - a[0])[0];
      return { id: c.id, name: c.name, why, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ id, name, why }) => ({ id, name, why }));
}
