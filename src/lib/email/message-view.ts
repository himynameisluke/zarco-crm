import "server-only";
import { load, type CheerioAPI } from "cheerio";

import { appUrl } from "@/lib/app-url";

import { escapeHtml } from "./merge";
import { htmlToText, sanitizeIncoming } from "./sanitize";

// Getting a stored message ready to read.

const elementsOf = ($: CheerioAPI) => $("body *").toArray();
type Element = ReturnType<typeof elementsOf>[number];

/**
 * Takes our own tracking back out of HTML: the pixel goes and links point where
 * they really go. Answers quote what we wrote, so without this, reading one in
 * the CRM, or answering it, would count as the customer opening our email.
 */
export function stripTracking(html: string): string {
  if (!html.includes("/t/o/") && !html.includes("/t/c/")) return html;
  const $ = load(html);
  // Any address, not only today's: old mail may carry an earlier one. Ours are recognised by their shape.
  $("img").each((_, img) => {
    if (/\/t\/o\/[\w-]{16,64}(?:$|[?#])/.test($(img).attr("src") ?? "")) $(img).remove();
  });
  $("a").each((_, a) => {
    const target = trackedTarget($(a).attr("href") ?? "");
    if (target) $(a).attr("href", target);
  });
  return $.html();
}

/** Where one of our click links leads, or null if it is not one. */
export function trackedTarget(href: string): string | null {
  if (!/\/t\/c\/[\w-]{16,64}\?/.test(href)) return null;
  try {
    const url = new URL(href, appUrl());
    const target = url.searchParams.get("u") ?? "";
    return url.searchParams.has("s") && /^https?:\/\//i.test(target) ? target : null;
  } catch {
    return null;
  }
}

/** Where each mail app starts the message being answered. */
const QUOTE_MARKERS = [
  "#divRplyFwdMsg", // Outlook on the web
  "#appendonsend", // Outlook on the web, above its rule
  "#mail-editor-reference-message-container", // Outlook for Mac and phones
  ".gmail_quote_container",
  ".gmail_quote",
  ".yahoo_quoted",
  ".moz-cite-prefix", // Thunderbird
  "blockquote[type=cite]", // Apple Mail, Thunderbird
  ".zmail_extra",
  "[data-crm-quote]", // ours
].join(",");

const TEXT_MARKER = /^(-{2,}\s*(original|forwarded) message\s*-{2,}|on\b[\s\S]{5,200}\bwrote:|_{20,})$/i;
/**
 * "From: … Sent: … To: … Subject: …", which desktop Outlook puts above the
 * message being answered. The lines run together once the tags are gone.
 */
const OUTLOOK_HEADER = /^\s*from:\s[\s\S]{1,300}?(sent|date):\s[\s\S]{1,300}?to:\s/i;

/**
 * Splits an email into what its author wrote and the earlier messages under it.
 * `quoted` is null when there are none, or when there would be nothing left
 * above them, as in a forward with no comment.
 */
export function splitQuoted(html: string): { body: string; quoted: string | null } {
  const $ = load(html);
  const start = findQuote($);
  if (!start) return { body: html, quoted: null };

  // The start itself, then whatever follows it at every level on the way up.
  const quoted = [$.html(start)];
  for (let node: Element | null = start; node && !$(node).is("body"); node = node.parent as Element | null) {
    const siblings = $(node).parent().contents().toArray();
    for (const after of siblings.slice(siblings.indexOf(node) + 1)) {
      quoted.push($.html(after));
      $(after).remove();
    }
  }
  $(start).remove();
  const hasWords = $("body").text().trim() !== "" || $("body img").length > 0;
  return hasWords ? { body: $("body").html() ?? "", quoted: quoted.join("") } : { body: html, quoted: null };
}

function findQuote($: CheerioAPI): Element | null {
  const isStart = (el: Element) => {
    if ($(el).is(QUOTE_MARKERS)) return true;
    if (!$(el).is("p, div, span")) return false;
    const text = $(el).text();
    if (text.length < 250 && TEXT_MARKER.test(text.trim())) return true;
    // The innermost element that begins so: the whole email does, in a forward.
    return OUTLOOK_HEADER.test(text) && !$(el).find("p, div").toArray().some((inner) => OUTLOOK_HEADER.test($(inner).text()));
  };
  const start = elementsOf($).find(isStart);
  return start ? widen($, start) : null;
}

/** Takes in the wrappers that hold nothing before the quoted part, and the rule above it. */
function widen($: CheerioAPI, start: Element): Element {
  let top = start;
  while (top.parent && !$(top.parent).is("body")) {
    const siblings = $(top.parent).contents().toArray();
    const before = siblings.slice(0, siblings.indexOf(top));
    if (before.some((n) => $(n).text().trim() !== "" || $(n).is("img"))) break;
    top = top.parent as Element;
  }
  return $(top).prev("hr")[0] ?? top;
}

/** What the author of an email wrote, as text, without the messages quoted under it. */
export function ownWords(message: { bodyHtml: string | null; bodyText: string | null }): string {
  return htmlToText(splitQuoted(message.bodyHtml ?? textToHtml(message.bodyText ?? "")).body);
}

export type ReadableMessage = { body: string; quoted: string | null; blockedImages: number };

/** An email as it is safe and pleasant to show. Put the result in <MessageBody>. */
export function readableMessage(
  message: { bodyHtml: string | null; bodyText: string | null },
  { images = false, inlineImages }: { images?: boolean; inlineImages?: Map<string, string> } = {},
): ReadableMessage {
  const html = message.bodyHtml ?? textToHtml(message.bodyText ?? "");
  const { body, quoted } = splitQuoted(withInlineImages(stripTracking(html), inlineImages));
  const clean = sanitizeIncoming(body, { images });
  const cleanQuoted = quoted ? sanitizeIncoming(quoted, { images }) : null;
  return {
    body: clean.html,
    quoted: cleanQuoted?.html ?? null,
    blockedImages: clean.blockedImages + (cleanQuoted?.blockedImages ?? 0),
  };
}

/** Puts pictures that came with the message (`src="cid:…"`) in their places. */
function withInlineImages(html: string, images?: Map<string, string>): string {
  if (!images?.size) return html;
  return html.replace(/(["'])cid:([^"']+)\1/gi, (whole, quote, id: string) => {
    const data = images.get(id.toLowerCase());
    return data ? `${quote}${data}${quote}` : whole;
  });
}

const textToHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replaceAll("\n", "<br>")}</p>`)
    .join("");
