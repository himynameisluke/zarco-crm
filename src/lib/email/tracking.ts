import "server-only";

import { appUrl } from "@/lib/app-url";
import { sign, verifySignature } from "@/lib/crypto/secrets";

// The public addresses inside a tracked email. The token is the send's
// tracking_token. A click link also carries a signature over its target, so
// /t/c can never be used to redirect anywhere we did not put in an email.

export const openPixelUrl = (token: string) => appUrl(`/t/o/${token}`);
export const unsubscribeUrl = (token: string) => appUrl(`/unsubscribe/${token}`);
/** Mail apps POST here for their own "Unsubscribe" button (RFC 8058). */
export const oneClickUnsubscribeUrl = (token: string) => appUrl(`/api/unsubscribe/${token}`);

export function clickUrl(token: string, target: string): string {
  const query = new URLSearchParams({ u: target, s: sign("click", `${token}\n${target}`) });
  return appUrl(`/t/c/${token}?${query}`);
}

export function isValidClick(token: string, target: string, signature: string): boolean {
  return /^https?:\/\//i.test(target) && verifySignature("click", `${token}\n${target}`, signature);
}

/** Sends every http(s) link in the HTML through the click counter. */
export function trackLinks(html: string, token: string): string {
  return html.replace(/(<a\b[^>]*?\shref=)(["'])(https?:\/\/[^"']+)\2/gi, (_, before, quote, href) => {
    const target = href.replaceAll("&amp;", "&");
    return `${before}${quote}${clickUrl(token, target).replaceAll("&", "&amp;")}${quote}`;
  });
}

const MACHINE =
  /bot|crawl|spider|scanner|preview|prefetch|barracuda|proofpoint|mimecast|symantec|trendmicro|forcepoint|fireeye|cloudmark|urldefense|safelinks|python-requests|curl|wget|go-http-client|headless|okhttp|java\//i;

/**
 * How Outlook for Windows names itself when it loads the pictures in an email
 * somebody has open. Office also asks for a link by this name, to look at it
 * before it hands it to the browser, so there it is not a person.
 */
const OFFICE = /ms-office/i;

/**
 * True when an open or click was probably a security scanner and not a person:
 * it says so, has no user agent, or came within seconds of sending. Those are
 * recorded but never counted or notified.
 */
export function looksAutomated(
  userAgent: string | null,
  sentAt: Date | null,
  now: Date = new Date(),
  what: "open" | "click" = "click",
): boolean {
  if (!userAgent || MACHINE.test(userAgent)) return true;
  if (what === "click" && OFFICE.test(userAgent)) return true;
  return sentAt !== null && now.getTime() - sentAt.getTime() < 5_000;
}
