import { companyKey, sameKeys } from "./organizations-names";
import { phoneKey } from "./views";

// Finding records that may be the same person or company. Pure.

export type Pair = { a: string; b: string; reason: string; /** Higher is surer. */ strength: number };

export type PersonToCompare = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  organizationId: string | null;
};
export type CompanyToCompare = { id: string; name: string; domain: string | null };

export const pairKey = (a: string, b: string) => [a, b].sort().join("+");

/** A person's name without case, accents or extra spaces. Empty if they have none. */
export function personKey(person: Pick<PersonToCompare, "firstName" | "lastName">): string {
  return [person.firstName, person.lastName]
    .filter(Boolean)
    .join(" ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Each pair once, with its best reason, surest first. */
function collect() {
  const pairs = new Map<string, Pair>();
  return {
    add(a: string, b: string, reason: string, strength: number) {
      const key = pairKey(a, b);
      const before = pairs.get(key);
      if (a !== b && (!before || before.strength < strength)) pairs.set(key, { a, b, reason, strength });
    },
    sorted: () => [...pairs.values()].sort((x, y) => y.strength - x.strength),
  };
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string | null): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** In a group of five, each is compared with the first: merging those four settles all five. */
function eachWithFirst<T>([first, ...rest]: T[], visit: (a: T, b: T) => void) {
  for (const other of rest) visit(first, other);
}

/**
 * Contacts with the same email address, the same phone and surname, or the
 * same full name at the same company (or where one has no company yet). Two
 * people with one name at two companies are left alone: that is common.
 */
export function similarContacts(people: readonly PersonToCompare[]): Pair[] {
  const found = collect();
  for (const group of groupBy(people, (p) => p.email?.trim().toLowerCase() || null)) {
    eachWithFirst(group, (a, b) => found.add(a.id, b.id, "Same email address", 3));
  }
  const phoneAndName = (p: PersonToCompare) => {
    const phone = phoneKey(p.phone ?? "");
    const surname = personKey(p).split(" ").at(-1);
    return phone.length >= 7 && surname ? `${phone} ${surname}` : null;
  };
  for (const group of groupBy(people, phoneAndName)) {
    eachWithFirst(group, (a, b) => found.add(a.id, b.id, "Same phone number and surname", 2));
  }
  // One word is not a full name: every "Sarah" is not the same person.
  const fullName = (p: PersonToCompare) => (personKey(p).includes(" ") ? personKey(p) : null);
  for (const group of groupBy(people, fullName)) {
    const employed = group.filter((p) => p.organizationId);
    for (const colleagues of groupBy(employed, (p) => p.organizationId)) {
      eachWithFirst(colleagues, (a, b) => found.add(a.id, b.id, "Same name at the same company", 2));
    }
    const loose = group.filter((p) => !p.organizationId);
    const anchor = employed[0] ?? loose[0];
    for (const p of loose) found.add(anchor.id, p.id, "Same name", 1);
  }
  return found.sorted();
}

/** Companies with the same domain, or names that are the same but for "Ltd" or a slip of the keyboard. */
export function similarCompanies(companies: readonly CompanyToCompare[]): Pair[] {
  const found = collect();
  for (const group of groupBy(companies, (c) => c.domain?.trim().toLowerCase() || null)) {
    eachWithFirst(group, (a, b) => found.add(a.id, b.id, "Same domain", 2));
  }
  const keyed = companies.map((c) => ({ ...c, key: companyKey(c.name) }));
  for (const group of groupBy(keyed, (c) => c.key)) {
    eachWithFirst(group, (a, b) => found.add(a.id, b.id, "Same name", 3));
  }
  // Comparing each with every other would take minutes with 5,000. Names that
  // are nearly the same start or end the same, and have the same numbers in.
  const digits = (key: string) => key.replace(/\D/g, "");
  for (const edge of [(k: string) => k.slice(0, 3), (k: string) => k.slice(-4)]) {
    for (const group of groupBy(keyed, (c) => `${edge(c.key)} ${digits(c.key)}`)) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const [a, b] = [group[i], group[j]];
          if (a.key !== b.key && sameKeys(a.key, b.key)) found.add(a.id, b.id, "Nearly the same name", 1);
        }
      }
    }
  }
  return found.sorted();
}
