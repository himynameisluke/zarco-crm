import type { EntityOption } from "@/lib/crm/search";

import type { Person } from "./recipient-field";

// What somebody was writing, kept in this browser tab until it is sent. It
// goes when the tab is closed, so nothing is left behind on a shared computer.

export type Draft = {
  to: Person[];
  cc: Person[];
  bcc: Person[];
  subject: string;
  bodyHtml: string;
  deal: EntityOption | null;
};

const PREFIX = "email-draft:";

export function readDraft(key: string): Draft | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(PREFIX + key) ?? "null") as Partial<Draft> | null;
    if (!stored || !Array.isArray(stored.to) || typeof stored.bodyHtml !== "string") return null;
    return { cc: [], bcc: [], subject: "", deal: null, to: stored.to, bodyHtml: stored.bodyHtml, ...stored };
  } catch {
    return null;
  }
}

/** Storage can be full or switched off. Writing an email works without it. */
export function saveDraft(key: string, draft: Draft): void {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(draft));
  } catch {}
}

export function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(PREFIX + key);
  } catch {}
}
