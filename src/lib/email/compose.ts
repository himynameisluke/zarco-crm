import type { EmailAddress } from "@/lib/db/schema";

import { cleanAddress, uniqueAddresses } from "./addresses";
import { escapeHtml, mergeHtml, mergeSubject, type MergeData, type MergeKey } from "./merge";

// Working out an answer: who it goes to, its subject, and what is filled in.
// Pure, and used in the browser as well as on the server.

export type ReplyMode = "reply" | "replyAll" | "forward";

type Original = {
  direction: "in" | "out";
  fromEmail: string;
  fromName: string | null;
  toRecipients: EmailAddress[];
  ccRecipients: EmailAddress[];
};

/**
 * Who an answer goes to. Answering our own email carries on to the same people.
 * `replyTo` is the address the sender asked for answers at, if it is another.
 */
export function replyRecipients(
  original: Original,
  mode: ReplyMode,
  me: string,
  replyTo: EmailAddress[] = [],
): { to: EmailAddress[]; cc: EmailAddress[] } {
  if (mode === "forward") return { to: [], cc: [] };
  const notMe = (list: EmailAddress[]) => uniqueAddresses(list).filter((a) => cleanAddress(a.email) !== cleanAddress(me));
  const sender = { email: original.fromEmail, name: original.fromName };
  const isMine = cleanAddress(original.fromEmail) === cleanAddress(me);
  const to = notMe(isMine ? original.toRecipients : replyTo.length > 0 ? replyTo : [sender]);
  if (mode === "reply") return { to, cc: [] };
  const everyone = notMe([...(isMine ? [] : original.toRecipients), ...original.ccRecipients]);
  const inTo = new Set(to.map((a) => cleanAddress(a.email)));
  return { to, cc: everyone.filter((a) => !inTo.has(cleanAddress(a.email))) };
}

/** "Re: Renewal", and not "Re: Re: Renewal". */
export function replySubject(subject: string | null, mode: ReplyMode): string {
  const plain = (subject ?? "").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim();
  return `${mode === "forward" ? "Fwd" : "Re"}: ${plain}`.trim();
}

const FIELD = /\{\{\s*([a-z_]+)\s*(\|[^{}]*)?\}\}/gi;

/** Merge fields that would leave a gap: nothing to put in, and no "|fallback" in the text. */
export function emptyFields(data: MergeData, ...texts: string[]): MergeKey[] {
  const empty = new Set<MergeKey>();
  for (const text of texts) {
    for (const [, name, fallback] of text.matchAll(FIELD)) {
      const key = name.toLowerCase() as MergeKey;
      if (key in data && !data[key]?.trim() && !fallback?.slice(1).trim()) empty.add(key);
    }
  }
  return [...empty];
}

/** Fills in a template, leaving any field there is no value for where it is, so that the writer sees it. */
export function fillTemplate(template: { subject: string; bodyHtml: string }, data: MergeData) {
  const gaps = emptyFields(data, template.subject, template.bodyHtml);
  const filled: MergeData = { ...data, ...Object.fromEntries(gaps.map((key) => [key, `{{${key}}}`])) };
  return { subject: mergeSubject(template.subject, filled), bodyHtml: mergeHtml(template.bodyHtml, filled) };
}

/** An earlier message as it is shown under an answer. */
export function quoteHtml(original: Original & { subject: string | null; sentAt: Date }, bodyHtml: string): string {
  const names = (list: EmailAddress[]) => list.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join("; ");
  const line = (label: string, value: string) => (value ? `<b>${label}:</b> ${escapeHtml(value)}<br>` : "");
  const sent = original.sentAt.toLocaleString("en-GB", {
    day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London",
  });
  return (
    `<hr style="border:0;border-top:1px solid #e5ddd3;margin:20px 0 12px"><div data-crm-quote="">` +
    `<p>${line("From", names([{ email: original.fromEmail, name: original.fromName }]))}${line("Sent", sent)}` +
    `${line("To", names(original.toRecipients))}${line("Cc", names(original.ccRecipients))}` +
    `${line("Subject", original.subject ?? "")}</p>${bodyHtml}</div>`
  );
}
