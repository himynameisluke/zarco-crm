import type { EmailAddress } from "@/lib/db/schema";

// What an email address tells us about who is behind it. Pure.

/** Mail providers open to anyone. Two people at one of these do not work together. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com",
  "outlook.com", "outlook.co.uk", "hotmail.com", "hotmail.co.uk", "hotmail.fr", "hotmail.de",
  "live.com", "live.co.uk", "msn.com", "passport.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.ie", "ymail.com", "rocketmail.com",
  "icloud.com", "me.com", "mac.com",
  "aol.com", "aol.co.uk", "proton.me", "protonmail.com", "pm.me", "tutanota.com", "tuta.io",
  "gmx.com", "gmx.co.uk", "gmx.net", "gmx.de", "web.de", "mail.com", "email.com", "zoho.com",
  "fastmail.com", "fastmail.fm", "hey.com", "yandex.com", "mail.ru", "qq.com", "163.com", "126.com",
  "btinternet.com", "btopenworld.com", "btconnect.com", "sky.com", "virginmedia.com", "virgin.net",
  "ntlworld.com", "blueyonder.co.uk", "talktalk.net", "tiscali.co.uk", "plus.com", "plusnet.com",
  "o2.co.uk", "orange.net", "orange.fr", "wanadoo.fr", "free.fr", "laposte.net", "comcast.net",
  "verizon.net", "att.net", "sbcglobal.net", "cox.net", "eircom.net",
]);

/** Endings under which anyone can register a name, so they never stand for one company. */
const SHARED_ENDINGS = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "nhs.uk", "ltd.uk", "plc.uk", "me.uk", "sch.uk", "net.uk",
  "com.au", "net.au", "org.au", "co.nz", "co.za", "co.in", "com.sg", "com.br", "co.jp", "com.hk",
  "onmicrosoft.com",
]);

export const cleanAddress = (email: string) => email.trim().toLowerCase();

export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();

export const isFreeMail = (emailOrDomain: string) => FREE_MAIL_DOMAINS.has(domainOf(emailOrDomain));

const ADDRESS = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[^\s@<>()[\],;:"\\.]{2,}$/;

export const isAddress = (text: string) => text.length <= 320 && ADDRESS.test(text.trim());

/**
 * The domains a company might be saved under for this one, most exact first:
 * mail.eu.acme.co.uk could belong to acme.co.uk. Nothing for a free mail
 * provider, which never stands for a company.
 */
export function companyDomains(domain: string): string[] {
  const labels = domain.toLowerCase().split(".").filter(Boolean);
  const found: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) {
    const candidate = labels.slice(i).join(".");
    if (isFreeMail(candidate) || SHARED_ENDINGS.has(candidate)) break;
    found.push(candidate);
  }
  return found;
}

/** "https://www.Acme.co.uk/about" as "acme.co.uk", or null if there is no domain in it. */
export function domainFromWebsite(website: string | null | undefined): string | null {
  const host = (website ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#:\s]/)[0];
  return host?.includes(".") ? host : null;
}

const SYSTEM_NAMES =
  /^(mailerdaemon|postmaster|bounces?|notifications?|notify|alerts?|automated|autoconfirm|autoreply|unsubscribe)$/;

/** True for an address that no person reads: no-reply, notifications, mail systems. */
export function isMachineAddress(email: string): boolean {
  const name = cleanAddress(email).split("@")[0] ?? "";
  const letters = name.replace(/[-_.]/g, "");
  return (
    /(no|donot|dont)reply/.test(letters) ||
    SYSTEM_NAMES.test(letters.split("+")[0] ?? "") ||
    /^bounces?[-_.+]/.test(name) ||
    /^microsoftexchange[0-9a-f]{20,}$/.test(letters)
  );
}

/** A name to start from when all we have is an address: "jo.smith@…" is "Jo Smith". */
export function nameFromAddress(email: string): string {
  const local = (email.split("@")[0] ?? "").split("+")[0] ?? "";
  return local
    .split(/[._-]+/)
    .filter((w) => w && !/^\d+$/.test(w))
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** "Smith, Jo" and "Jo Smith (Acme)" both as first and last name. */
export function splitName(name: string | null | undefined, email: string): { firstName: string; lastName: string } {
  let full = (name ?? "")
    .replace(/\(.*?\)|\[.*?\]|"/g, " ")
    // Quotes round a word, but not the one in O'Brien.
    .replace(/(^|\s)'|'(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!full || full.includes("@")) full = nameFromAddress(email);
  const [before, after] = full.split(/,\s*/);
  if (after && !after.includes(" ") && before) full = `${after} ${before}`;
  const [firstName = "", ...rest] = full.split(" ");
  return { firstName, lastName: rest.join(" ") };
}

/** A company name to start from: "harrow-dene.co.uk" is "Harrow Dene". */
export function companyNameFromDomain(domain: string): string {
  const name = companyDomains(domain).at(-1) ?? domain;
  return (name.split(".")[0] ?? "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Addresses somebody typed or pasted: "Jo Smith <jo@acme.com>, sam@acme.com; …".
 * Anything that is not an address comes back in `invalid`, as it was typed.
 */
export function parseAddresses(text: string): { valid: EmailAddress[]; invalid: string[] } {
  const valid: EmailAddress[] = [];
  const invalid: string[] = [];
  // Split on separators, but not inside quotes or angle brackets.
  const parts = text.match(/(?:"[^"]*"|<[^>]*>|[^,;\n"<])+/g) ?? [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const bracketed = /^(.*?)<([^>]+)>$/.exec(trimmed);
    const address = cleanAddress(bracketed?.[2] ?? trimmed);
    if (isAddress(address)) {
      valid.push({ email: address, name: bracketed?.[1].replace(/"/g, "").trim() || null });
      continue;
    }
    // "jo@acme.com sam@acme.com", as pasted from a list with no commas.
    const words = trimmed.split(/\s+/);
    if (words.length > 1 && words.every(isAddress)) valid.push(...words.map((w) => ({ email: cleanAddress(w), name: null })));
    else invalid.push(trimmed);
  }
  return { valid, invalid };
}

/** The same people once each, keeping the first of each address. */
export function uniqueAddresses(addresses: readonly EmailAddress[]): EmailAddress[] {
  const seen = new Set<string>();
  return addresses.filter((a) => {
    const key = cleanAddress(a.email);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
