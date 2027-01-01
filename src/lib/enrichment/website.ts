import "server-only";

import { domainKind, toDomain } from "./domain";
import { parseHtml } from "./parse-html";
import { politely } from "./polite";
import { FetchProblem, safeFetch, type SafeFetch, type SafeResponse } from "./safe-fetch";
import type { WebsiteFacts } from "./types";
import { readWebsite, type PageFacts } from "./website-read";

const PAGE = { accept: ["text/html", "application/xhtml+xml"] };

/**
 * What a company's website says about it: its front page, and its contact page
 * when the front page has no phone number or address. Two pages at most, and
 * one small request to check that the logo loads.
 */
export async function lookUpWebsite(
  address: string,
  { fetchPage = safeFetch, signal }: { fetchPage?: SafeFetch; signal?: AbortSignal } = {},
): Promise<WebsiteFacts> {
  const get = (url: string, accept = PAGE.accept) =>
    politely(new URL(url).hostname, () => fetchPage(url, { accept, signal }));

  const { page, badCertificate } = await openFrontPage(address, get);
  const domain = toDomain(page.url.href);
  if (domain && domainKind(domain) === "social") {
    throw new FetchProblem("type", `The address leads to a page on ${domain}, not to a website of their own`);
  }
  const front = await readPage(page);
  const facts = front.state === "live" ? await withContactPage(front, get) : front;
  const { logos, contactUrl: _, ...rest } = facts;
  if (front.state !== "live") {
    // Whoever is selling the name is not the company.
    return {
      ...rest, url: page.url.href, badCertificate,
      name: null, description: null, logoUrl: null, phone: null, linkedinUrl: null, socials: [], address: null, companyNumber: null,
    };
  }
  return { ...rest, url: page.url.href, badCertificate, logoUrl: await firstThatLoads(logos, get) };
}

type Get = (url: string, accept?: string[]) => Promise<SafeResponse>;

async function readPage(page: SafeResponse): Promise<PageFacts> {
  const $ = await parseHtml(page.text());
  if (!$) throw new FetchProblem("unreadable", "The page is too tangled to read");
  return readWebsite($, page.url);
}

/** Tries the address as given, then the variations a browser or a person would. */
async function openFrontPage(address: string, get: Get): Promise<{ page: SafeResponse; badCertificate: boolean }> {
  const given = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  let problem: unknown;
  let badCertificate = false;
  for (const url of variations(given)) {
    try {
      const page = await get(url);
      // Another spelling of the name with a good certificate is no cause for alarm.
      return { page, badCertificate: badCertificate && page.url.protocol === "http:" };
    } catch (error) {
      // The first reason is the one worth telling: it is about the address as given.
      problem ??= error;
      if (!(error instanceof FetchProblem)) throw error;
      if (error.kind === "certificate") badCertificate = true;
      // Another spelling of the name will not help with any other problem.
      if (!["dns", "connection", "certificate"].includes(error.kind)) break;
    }
  }
  throw problem;
}

function variations(address: string): string[] {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return [address];
  }
  const all = [url.href];
  const other = new URL(url);
  other.hostname = url.hostname.startsWith("www.") ? url.hostname.slice(4) : `www.${url.hostname}`;
  if (!/^[\d.]+$|^\[/.test(url.hostname)) all.push(other.href);
  if (url.protocol === "https:") all.push(url.href.replace(/^https:/, "http:"));
  return all;
}

async function withContactPage(front: PageFacts, get: Get): Promise<PageFacts> {
  if (!front.contactUrl || (front.phone && front.address)) return front;
  try {
    const page = await get(front.contactUrl);
    const contact = await readPage(page);
    return {
      ...front,
      phone: front.phone ?? contact.phone,
      address: front.address ?? contact.address,
      linkedinUrl: front.linkedinUrl ?? contact.linkedinUrl,
      companyNumber: front.companyNumber ?? contact.companyNumber,
      socials: front.socials.length > 0 ? front.socials : contact.socials,
    };
  } catch {
    return front; // The front page is enough.
  }
}

async function firstThatLoads(logos: string[], get: Get): Promise<string | null> {
  for (const logo of logos.slice(0, 3)) {
    try {
      const image = await get(logo, ["image/"]);
      if (!image.truncated && image.body.length > 0) return image.url.protocol === "https:" ? image.url.href : null;
    } catch {
      // Try the next.
    }
  }
  return null;
}
