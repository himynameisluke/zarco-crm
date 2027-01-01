import { codeWords } from "@/lib/code-words";
import { formatDateShort, formatMoney } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { SEQUENCE_STATUSES } from "@/lib/marketing/sequence-status";
import { QUOTE_STATUS_LABEL, quoteStatus, type QuoteStatus } from "@/lib/quotes/status";

// The kinds of record search knows about, and how each is described. Pure.

export const RECORD_KINDS = [
  "contact",
  "organization",
  "deal",
  "quote",
  "contract",
  "project",
  "thread",
  "licence",
  "invoice",
  "task",
  "campaign",
  "sequence",
  "list",
  "template",
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const KIND_LABELS: Record<RecordKind, { one: string; many: string }> = {
  contact: { one: "contact", many: "Contacts" },
  organization: { one: "company", many: "Companies" },
  deal: { one: "deal", many: "Deals" },
  quote: { one: "quote", many: "Quotes" },
  contract: { one: "contract", many: "Contracts" },
  project: { one: "project", many: "Projects" },
  thread: { one: "email", many: "Emails" },
  licence: { one: "licence", many: "Licences" },
  invoice: { one: "invoice", many: "Invoices" },
  task: { one: "task", many: "Tasks" },
  campaign: { one: "campaign", many: "Campaigns" },
  sequence: { one: "sequence", many: "Sequences" },
  list: { one: "list", many: "Lists" },
  template: { one: "email template", many: "Email templates" },
};

export function isRecordKind(value: unknown): value is RecordKind {
  return RECORD_KINDS.includes(value as RecordKind);
}

const PATHS: Record<RecordKind, string> = {
  contact: "/contacts",
  organization: "/organizations",
  deal: "/deals",
  quote: "/quotes",
  contract: "/renewals",
  project: "/projects",
  thread: "/inbox",
  licence: "/licences",
  invoice: "/invoices",
  task: "/tasks",
  campaign: "/campaigns",
  sequence: "/sequences",
  list: "/lists",
  template: "/campaigns/templates",
};

export type RecordRef = { kind: RecordKind; id: string };

/** A record's page. Tasks have none, so one opens what it is about, or the list. */
export function recordHref({ kind, id }: RecordRef, about?: { type: string | null; id: string | null }): string {
  if (kind !== "task") return `${PATHS[kind]}/${id}`;
  return about?.id && isRecordKind(about.type) ? `${PATHS[about.type]}/${about.id}` : "/tasks?who=all";
}

/** Which record a page is about: "/deals/<id>/edit" is that deal. Null for lists and everything else. */
export function recordAt(pathname: string): RecordRef | null {
  const [, folder, id] = /^(\/[a-z]+(?:\/[a-z]+)?)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/|$)/.exec(pathname) ?? [];
  const kind = RECORD_KINDS.find((k) => k !== "task" && PATHS[k] === folder);
  return kind ? { kind, id } : null;
}

/** "deal:<id>,contact:<id>" as records. Anything else in it is skipped. */
export function parseRefs(text: string | null): RecordRef[] {
  return (text ?? "")
    .slice(0, 2000)
    .split(",")
    .flatMap((part) => {
      const [kind, id] = part.split(":");
      return isRecordKind(kind) && isUuid(id) ? [{ kind, id }] : [];
    });
}

/** One row from the search query: the same columns for every kind. */
export type RecordRow = {
  kind: RecordKind;
  id: string;
  title: string | null;
  company: string | null;
  extra: string | null;
  code: string | null;
  pence: number | string | null;
  currency: string | null;
  day: Date | string | null;
  about_type: string | null;
  about_id: string | null;
};

export type SearchHit = RecordRef & { title: string; detail: string; href: string };

const UNTITLED: Partial<Record<RecordKind, string>> = { contact: "Unnamed contact", thread: "(no subject)" };

export function describe(row: RecordRow): SearchHit {
  const money = row.pence === null ? null : formatMoney(Number(row.pence), row.currency ?? "GBP");
  const day = row.day ? formatDateShort(row.day) : null;
  const details: Record<RecordKind, (string | null)[]> = {
    contact: [row.extra, row.company],
    organization: [row.extra],
    deal: [row.company, row.code && codeWords(row.code), money],
    // A quote's `extra` is the last day it is good for: one that has run out is still stored as sent.
    quote: [
      row.company,
      row.code && QUOTE_STATUS_LABEL[quoteStatus({ status: row.code as QuoteStatus, validUntil: row.extra })],
      money,
    ],
    contract: [row.company, row.code && codeWords(row.code), day && `ends ${day}`],
    project: [row.company, row.code && codeWords(row.code)],
    thread: [row.extra, row.company, day],
    licence: [row.company === row.title ? null : row.company, row.code && codeWords(row.code)],
    invoice: [row.company, row.code && codeWords(row.code), money],
    task: [row.code && codeWords(row.code), day && `due ${day}`],
    campaign: [row.code && codeWords(row.code), day],
    sequence: [SEQUENCE_STATUSES.find((s) => s.value === row.code)?.label ?? null, row.extra],
    list: [row.code === "dynamic" ? "Live list" : "Fixed list", row.extra],
    template: [row.extra],
  };
  return {
    kind: row.kind,
    id: row.id,
    title: row.title?.trim() || UNTITLED[row.kind] || "Untitled",
    detail: details[row.kind].filter(Boolean).join(" · "),
    href: recordHref(row, { type: row.about_type, id: row.about_id }),
  };
}
