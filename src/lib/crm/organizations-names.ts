// Telling companies apart by name and domain. Pure: used by the forms, the
// import and the duplicates page, so all three agree on what is the same.

/** Mail anyone can have. The part after the @ says nothing about where they work. */
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.co.uk", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk",
  "msn.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "aol.co.uk",
  "btinternet.com", "btopenworld.com", "sky.com", "virginmedia.com", "ntlworld.com", "talktalk.net", "tiscali.co.uk",
  "blueyonder.co.uk", "proton.me", "protonmail.com", "pm.me", "fastmail.com", "zoho.com", "gmx.com", "gmx.co.uk", "mail.com",
]);

/** "https://www.Acme.co.uk/about" or "jo@acme.co.uk" as "acme.co.uk". Null when there is no domain in it. */
export function toDomain(input: string | null | undefined): string | null {
  const host = (input ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^.*@/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const label = "[a-z0-9\\u00a1-\\uffff]([a-z0-9\\u00a1-\\uffff-]*[a-z0-9\\u00a1-\\uffff])?";
  return host.length <= 253 && new RegExp(`^(${label}\\.)+${label}$`).test(host) && !/^[\d.]+$/.test(host) ? host : null;
}

/** The company's domain in a work email address. Null for a personal one. */
export function workDomain(email: string | null | undefined): string | null {
  const domain = email?.includes("@") ? toDomain(email) : null;
  return domain && !FREE_MAIL.has(domain) ? domain : null;
}

/** A first guess at a company's name: "holt-consulting.co.uk" as "Holt Consulting". */
export function nameFromDomain(domain: string): string {
  return domain
    .split(".")[0]
    .split("-")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

const LEGAL = /\s+(ltd|limited|llp|lp|plc|cic|inc|incorporated|corp|corporation|co|company|llc|gmbh|ag|sa|sas|sarl|bv|nv|oy|ab|as|pty|uk)$/;

/** What is left of a name once case, accents, punctuation and "Ltd" are ignored. */
export function companyKey(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  let key = words.replace(/^the\s+(?=\S)/, "");
  while (LEGAL.test(key)) key = key.replace(LEGAL, "");
  // A name in emoji or punctuation alone still has to be equal only to itself.
  return key || name.trim().toLowerCase();
}

/** "Meridian Legal" and "Meridian Legal LLP", or a letter or two apart. */
export function nearlySameName(a: string, b: string): boolean {
  return sameKeys(companyKey(a), companyKey(b));
}

/** nearlySameName for names whose keys have been worked out already. */
export function sameKeys(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 3) return false;
  // "Studio 7" and "Studio 9" are one letter apart and not the same.
  if (a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false;
  return similarity(a, b) >= 0.8;
}

/** From 0 to 1: how many pairs of letters two words share (the Dice coefficient). */
function similarity(a: string, b: string): number {
  const pairs = (text: string) => {
    const counts = new Map<string, number>();
    for (let i = 0; i < text.length - 1; i++) {
      const pair = text.slice(i, i + 2);
      counts.set(pair, (counts.get(pair) ?? 0) + 1);
    }
    return counts;
  };
  const theirs = pairs(b);
  let shared = 0;
  for (const [pair, n] of pairs(a)) shared += Math.min(n, theirs.get(pair) ?? 0);
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}
