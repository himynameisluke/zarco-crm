import type { CheerioAPI } from "cheerio";

import type { PostalAddress, SocialLink, WebsiteFacts } from "./types";

// Reads facts about a company from the HTML of its website. Pure: the fetching
// is in website.ts. Everything here was written by a stranger, so each value is
// cleaned and cut to length, and links are kept only if they are http or https.

export type PageFacts = Omit<WebsiteFacts, "badCertificate" | "logoUrl" | "url"> & {
  /** Possible logos, best first. The caller checks that one loads. */
  logos: string[];
  /** Their contact page, when it is on the same site. */
  contactUrl: string | null;
};

const NETWORKS: { network: string; hosts: string[]; path: RegExp }[] = [
  { network: "LinkedIn", hosts: ["linkedin.com"], path: /^\/(company|school|showcase)\/([^/]+)/ },
  { network: "X", hosts: ["x.com", "twitter.com"], path: /^\/(?!share|intent|home|search|hashtag|i\/)([A-Za-z0-9_]{1,15})\/?$/ },
  { network: "Facebook", hosts: ["facebook.com"], path: /^\/(?!sharer|share|dialog|plugins|tr\b)([^/]+)/ },
  { network: "Instagram", hosts: ["instagram.com"], path: /^\/(?!p\/|explore|share)([^/]+)/ },
  { network: "YouTube", hosts: ["youtube.com"], path: /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/ },
  { network: "TikTok", hosts: ["tiktok.com"], path: /^\/(@[^/]+)/ },
  { network: "GitHub", hosts: ["github.com"], path: /^\/([^/]+)\/?$/ },
];

/** Text safe to store and show: one line, no control or direction-changing characters, not too long. */
export function cleanText(value: unknown, max = 300): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value)
    .replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).trimEnd()}…`;
}

/** An absolute http or https address, or null. */
export function webAddress(value: unknown, base?: string | URL): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Takes the page apart as it goes, so read each one only once. */
export function readWebsite($: CheerioAPI, url: URL): PageFacts {
  const organization = findOrganization($);
  const meta = (key: string) =>
    cleanText($(`meta[property="${key}"], meta[name="${key}"]`).first().attr("content"), 500);
  const title = cleanText($("title").first().text());

  // Through an array, because cheerio's own map() takes seconds on a page with 20,000 links.
  const links = $("a[href]")
    .toArray()
    .map((a) => ({ href: $(a).attr("href") ?? "", label: $(a).text() }));
  const socials = findSocials([...links.map((l) => l.href), ...strings(organization?.sameAs)], url);
  const text = visibleText($);

  return {
    state: pageState(url, title ?? "", text),
    name: cleanText(organization?.name, 200) ?? meta("og:site_name") ?? nameFromTitle(title),
    description: meta("description") ?? meta("og:description") ?? cleanText(organization?.description, 500),
    logos: findLogos($, organization, url),
    phone: findPhone(organization, links.map((l) => l.href)),
    linkedinUrl: socials.find((s) => s.network === "LinkedIn")?.url ?? null,
    socials,
    address: findAddress(organization),
    companyNumber: findCompanyNumber(text),
    contactUrl: findContactPage(links, url),
  };
}

// --- Structured data ------------------------------------------------------

type Json = Record<string, unknown>;

/** The JSON-LD object that describes the organisation itself, if there is one. */
function findOrganization($: CheerioAPI): Json | null {
  const found: Json[] = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 6 || found.length > 50) return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
    if (!node || typeof node !== "object") return;
    const object = node as Json;
    const types = strings(object["@type"]);
    const looksRight = ["address", "telephone", "logo", "sameAs", "contactPoint"].some((key) => key in object);
    if (types.some((t) => /(Organization|Corporation|Business|Store|Service|Agency|Attorney|Dentist|Company)$/.test(t)) && looksRight) {
      found.push(object);
    }
    for (const key of ["@graph", "publisher", "mainEntity", "about", "provider", "parentOrganization"]) {
      if (key in object) visit(object[key], depth + 1);
    }
  };
  $('script[type="application/ld+json"]').each((_, script) => {
    try {
      // A raw line break inside a string is the usual mistake in these.
      visit(JSON.parse($(script).text().replace(/[\u0000-\u001f]+/g, " ")), 0);
    } catch {
      // Broken structured data is common. The rest of the page still counts.
    }
  });
  return found.find((o) => o.address) ?? found[0] ?? null;
}

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
}

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);

function findAddress(organization: Json | null): PostalAddress | null {
  const given = first(organization?.address);
  if (!given || typeof given !== "object") return null;
  const a = given as Json;
  const country = first(a.addressCountry);
  const address = {
    addressLine: cleanText(strings(a.streetAddress).join(", "), 200),
    city: cleanText(first(a.addressLocality), 100),
    postcode: cleanText(first(a.postalCode), 20),
    country: countryName(cleanText(country && typeof country === "object" ? (country as Json).name : country, 60)),
  };
  return address.addressLine || address.city || address.postcode ? address : null;
}

/** "GB" and "UK" as "United Kingdom". Anything longer is kept as written. */
export function countryName(value: string | null): string | null {
  if (!value) return null;
  const code = value.toUpperCase();
  if (["UK", "GB", "GBR", "GREAT BRITAIN", "ENGLAND", "SCOTLAND", "WALES", "NORTHERN IRELAND"].includes(code)) return "United Kingdom";
  if (!/^[A-Z]{2}$/.test(code)) return value;
  try {
    return new Intl.DisplayNames("en-GB", { type: "region" }).of(code) ?? value;
  } catch {
    return value;
  }
}

// --- The page itself ------------------------------------------------------

function findLogos($: CheerioAPI, organization: Json | null, url: URL): string[] {
  const icon = (selector: string) =>
    $(selector)
      .toArray()
      .map((el) => ({
        href: $(el).attr("href") ?? "",
        size: /svg/i.test(`${$(el).attr("type")} ${$(el).attr("href")}`) ? 512 : Number.parseInt($(el).attr("sizes") ?? "0", 10) || 0,
      }))
      .sort((a, b) => b.size - a.size);
  const icons = icon('link[rel~="icon"]');
  const logo = first(organization?.logo);
  return [
    // Square and made to stand alone, which is what the CRM needs.
    ...icon('link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]').map((i) => i.href),
    ...icons.filter((i) => i.size >= 48).map((i) => i.href),
    logo && typeof logo === "object" ? ((logo as Json).url ?? (logo as Json).contentUrl) : logo,
    ...icons.filter((i) => i.size < 48).map((i) => i.href),
    "/favicon.ico",
    $('meta[property="og:image"]').first().attr("content"),
  ]
    .map((candidate) => webAddress(candidate, url)?.replace(/^http:/, "https:") ?? null)
    .filter((address, i, all): address is string => address !== null && all.indexOf(address) === i)
    .slice(0, 8);
}

/** A telephone number as written, if it has a sensible number of digits. */
export function cleanPhone(value: unknown): string | null {
  const text = cleanText(value, 40)
    ?.replace(/^(tel|telephone|phone)\s*[:.]?\s*/i, "")
    .replace(/[^\d+()\s.-]/g, "")
    .trim();
  const digits = text?.replace(/\D/g, "") ?? "";
  if (!text || digits.length < 9 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return null;
  return text;
}

function findPhone(organization: Json | null, hrefs: string[]): string | null {
  const contact = first(organization?.contactPoint);
  const fromLinks = hrefs
    .filter((href) => /^tel:/i.test(href))
    .map((href) => {
      try {
        return decodeURIComponent(href.slice(4));
      } catch {
        return href.slice(4);
      }
    });
  return (
    [first(organization?.telephone), contact && typeof contact === "object" ? (contact as Json).telephone : null, ...fromLinks]
      .map(cleanPhone)
      .find(Boolean) ?? null
  );
}

function findSocials(hrefs: string[], base: URL): SocialLink[] {
  const found = new Map<string, string>();
  for (const href of hrefs) {
    const address = webAddress(href, base);
    if (!address) continue;
    const { hostname, pathname } = new URL(address);
    const host = hostname.replace(/^(www|m|[a-z]{2})\./, "");
    const match = NETWORKS.find((n) => n.hosts.includes(host));
    const path = match && !found.has(match.network) ? match.path.exec(pathname)?.[0] : null;
    if (match && path) found.set(match.network, `https://www.${match.hosts[0]}${path.replace(/\/$/, "")}`);
  }
  return [...found].map(([network, url]) => ({ network, url }));
}

function visibleText($: CheerioAPI): string {
  $("script, style, noscript, template, svg").remove();
  return ($("body").text() || $.root().text()).replace(/\s+/g, " ").slice(0, 200_000);
}

/** "Registered in England and Wales No. 01234567", which UK companies must show. */
export function findCompanyNumber(text: string): string | null {
  const pattern =
    /(?:company|registration|registered|reg\.?)\s{0,3}(?:in\s(?:england|scotland|wales|northern ireland)(?:\s?(?:and|&|\/)\s?wales)?)?[\s,:()-]{0,5}(?:(?:company|registration|registered|reg\.?)\s{0,3})?(?:with\s)?(?:number|num|no\.?|nr\.?|#)[\s:.]{0,4}((?:SC|NI|OC|SO|NC)\s?\d{6}|\d{7,8})(?!\d)/gi;
  const numbers = new Set([...text.matchAll(pattern)].map((m) => normaliseCompanyNumber(m[1])));
  numbers.delete(null);
  // Two different ones, perhaps a parent's as well, leave us guessing.
  return numbers.size === 1 ? [...numbers][0] : null;
}

/** "1234567" and "sc 123456" as Companies House writes them, or null if it is not a company number. */
export function normaliseCompanyNumber(value: string | null | undefined): string | null {
  const text = value?.toUpperCase().replace(/\s/g, "") ?? "";
  if (/^\d{1,8}$/.test(text)) return /^0+$/.test(text) ? null : text.padStart(8, "0");
  return /^[A-Z]{2}\d{6}$/.test(text) || /^[A-Z]{2}\d{5}[A-Z]$/.test(text) ? text : null;
}

function findContactPage(links: { href: string; label: string }[], url: URL): string | null {
  for (const { href, label } of links) {
    if (!/contact/i.test(`${href} ${label}`) || /^(mailto|tel|javascript):/i.test(href)) continue;
    const address = webAddress(href, url);
    if (!address) continue;
    const page = new URL(address);
    page.hash = "";
    if (page.hostname === url.hostname && page.pathname !== url.pathname) return page.href;
  }
  return null;
}

const SEPARATOR = /\s+[|–—·»:-]+\s+/;

/** The company's half of "Managed IT support | Acme Ltd". Only when it is clear which half that is. */
function nameFromTitle(title: string | null): string | null {
  const parts = title?.split(SEPARATOR).map((p) => p.trim()).filter(Boolean) ?? [];
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0].length <= 60 ? parts[0] : null;
  const notHome = parts.filter((p) => !/^(home|homepage|welcome)$/i.test(p));
  return notHome.reduce((a, b) => (b.length < a.length ? b : a), notHome[0] ?? parts[0]);
}

const PARKING_HOSTS = /(^|\.)(sedo(parking)?\.com|hugedomains\.com|dan\.com|afternic\.com|parkingcrew\.net|bodis\.com|undeveloped\.com|parklogic\.com)$/;
const PARKED =
  /(domain(?: name)?(?: \S+)? (?:is|may be|has been)(?: \w+)? (?:for sale|parked|available for purchase)|buy this domain|parked free|this domain is registered|domain has expired|make an offer on this domain|inquire about this domain)/i;
const PLACEHOLDER =
  /(welcome to nginx|apache2? .{0,40}default page|iis windows server|future home of something|default web ?site page|site is (?:coming soon|under construction)|website coming soon|index of \/$)/i;

/** A real site, one put up by whoever is selling the name, or a server nobody has set up yet. */
function pageState(url: URL, title: string, text: string): WebsiteFacts["state"] {
  if (PARKING_HOSTS.test(url.hostname) || (/godaddy\.com$/.test(url.hostname) && /forsale|domainsearch/.test(url.pathname))) {
    return "parked";
  }
  // A real page that happens to mention one of these has a lot more on it.
  if (text.length > 3000) return "live";
  const all = `${title} ${text}`;
  if (PARKED.test(all)) return "parked";
  return PLACEHOLDER.test(all) ? "placeholder" : "live";
}
