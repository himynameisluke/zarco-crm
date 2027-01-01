import { load } from "cheerio";

import { coreWords, nameWords } from "./company-name";
import type { NewsItem } from "./types";
import { cleanText, webAddress } from "./website-read";

// Reading a news search, and throwing out what is about somebody else. Pure.

/** A news search's answer: GDELT's JSON, or RSS from a feed somebody has set instead. Null if it is neither. */
export function readNews(text: string): NewsItem[] | null {
  const body = text.trim();
  if (body.startsWith("{")) {
    try {
      const { articles = [] } = JSON.parse(body) as { articles?: Record<string, unknown>[] };
      return articles.flatMap((a) => item(a.title, a.url, a.domain, compactDate(a.seendate)));
    } catch {
      return null;
    }
  }
  if (!/<(rss|feed|rdf)/i.test(body.slice(0, 1000))) return null;
  const $ = load(body, { xml: true });
  return $("item")
    .get()
    .flatMap((el) => {
      const field = (name: string) => $(el).children(name).first().text();
      return item(field("title"), field("link"), field("source") || field("News\\:Source"), field("pubDate"));
    });
}

function item(rawTitle: unknown, rawUrl: unknown, rawSource: unknown, rawDate: unknown): NewsItem[] {
  const url = webAddress(rawUrl);
  const title = cleanText(rawTitle, 250);
  if (!url || !title) return [];
  const source = cleanText(rawSource, 80) ?? new URL(url).hostname.replace(/^www\./, "");
  const date = new Date(typeof rawDate === "string" ? rawDate : "");
  return [
    {
      // Some feeds add " - The Times" to every headline.
      title: title.endsWith(` - ${source}`) ? title.slice(0, -source.length - 3) : title,
      url,
      source,
      publishedAt: Number.isNaN(date.getTime()) ? null : date.toISOString(),
    },
  ];
}

/** "20270101T093000Z" as a date the browser can read. */
const compactDate = (value: unknown) =>
  typeof value === "string" ? value.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z") : "";

export type NewsSubject = { name: string; domain: string | null; city: string | null; industry: string | null };

/** The name as people say it, to search for: "Acme Widgets Ltd" as "Acme Widgets". */
export function searchName(name: string): string {
  const kept = coreWords(name).length;
  const words = name.replace(/["“”()]/g, " ").trim().split(/\s+/);
  const counted = (n: number) => nameWords(words.slice(0, n).join(" ")).length;
  let end = words.length;
  while (end > 1 && counted(end - 1) >= kept) end--;
  return words.slice(0, end).join(" ").replace(/[,.&-]+$/, "").trim();
}

const YEAR_MS = 366 * 86_400_000;

/**
 * The stories that are about this company, newest first. The headline has to
 * have the whole name in it. A one-word name ("Apex") is shared by too many
 * others, so its headline needs something more: their town, their trade, or
 * that it came from their own site.
 */
export function aboutCompany(items: NewsItem[], subject: NewsSubject, now = new Date()): NewsItem[] {
  const name = coreWords(subject.name);
  if (name.length === 0) return [];
  const spoken = searchName(subject.name);
  const hints = [...nameWords(subject.city ?? ""), ...nameWords(subject.industry ?? "")].filter((w) => w.length > 3);

  const seen = new Set<string>();
  return items
    .filter((story) => {
      const headline = nameWords(story.title);
      const key = headline.join(" ");
      if (seen.has(key)) return false;
      if (story.publishedAt && now.getTime() - Date.parse(story.publishedAt) > YEAR_MS) return false;
      const at = headline.findIndex((_, i) => name.every((word, n) => headline[i + n] === word));
      if (at < 0) return false;
      if (name.length === 1) {
        const ownSite = subject.domain !== null && new URL(story.url).hostname.endsWith(subject.domain);
        if (!story.title.includes(spoken)) return false; // "apex", the ordinary word
        if (!ownSite && !hints.some((hint) => headline.includes(hint))) return false;
      }
      seen.add(key);
      return true;
    })
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
    .slice(0, 5);
}
