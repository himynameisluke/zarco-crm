// Reading a company's own domain from what somebody typed. Pure.

/** Anyone can have an address here, so it says nothing about a company. */
const FREE_EMAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com",
  "yahoo.com", "yahoo.co.uk", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "aol.co.uk", "btinternet.com",
  "btopenworld.com", "sky.com", "virginmedia.com", "ntlworld.com", "blueyonder.co.uk", "talktalk.net", "tiscali.co.uk",
  "proton.me", "protonmail.com", "gmx.com", "gmx.co.uk", "mail.com", "zoho.com",
]);

/** A page here belongs to a company, but the domain does not. */
const SOCIAL = ["facebook.com", "linkedin.com", "instagram.com", "twitter.com", "x.com", "youtube.com", "tiktok.com", "linktr.ee"];
const HOSTING = [
  "wixsite.com", "wordpress.com", "blogspot.com", "weebly.com", "squarespace.com", "myshopify.com", "webflow.io",
  "business.site", "sites.google.com", "github.io", "notion.site", "netlify.app", "vercel.app", "web.app", "godaddysites.com",
  "azurewebsites.net", "onmicrosoft.com", "sharepoint.com",
];

const isOrUnder = (domain: string, list: readonly string[]) => list.some((d) => domain === d || domain.endsWith(`.${d}`));

/** "https://www.Acme.co.uk/about" as "acme.co.uk", or null if there is no domain in it. */
export function toDomain(input: string | null | undefined): string | null {
  const text = input?.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    const host = url.hostname.replace(/\.$/, "").replace(/^www\./, "");
    // At least two labels, and a last one that is not a number, so not an IP address.
    return /^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host) && host.length <= 253 ? host : null;
  } catch {
    return null;
  }
}

export type DomainKind = "own" | "hosted" | "social" | "free-email";

/** Whose domain it is. Only a company's own says anything about its email or when it was set up. */
export function domainKind(domain: string): DomainKind {
  if (FREE_EMAIL.has(domain)) return "free-email";
  if (isOrUnder(domain, SOCIAL)) return "social";
  if (isOrUnder(domain, HOSTING)) return "hosted";
  return "own";
}

const SECOND_LEVEL = new Set([
  "co", "com", "org", "net", "gov", "ac", "edu", "ltd", "plc", "me", "nhs", "police", "sch", "mod", "gob", "or", "ne", "go",
]);

/**
 * The domain a subdomain belongs to: "shop.acme.co.uk" gives "acme.co.uk".
 * Null when it is already the top one. Country endings such as .co.uk are
 * recognised by shape, which is right for the ones we meet.
 */
export function parentDomain(domain: string): string | null {
  const labels = domain.split(".");
  const ending = labels.length > 2 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 2 : 1;
  return labels.length > ending + 1 ? labels.slice(1).join(".") : null;
}

/** The top domain of a name: "www.shop.acme.co.uk" gives "acme.co.uk". */
export function topDomain(domain: string): string {
  let top = domain;
  for (let up = parentDomain(top); up; up = parentDomain(top)) top = up;
  return top;
}
