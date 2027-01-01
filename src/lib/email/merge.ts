// Merge fields: {{first_name}}, or {{first_name|there}} to say what to use when
// the contact has none. Pure.

export const MERGE_FIELDS = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "full_name", label: "Full name" },
  { key: "title", label: "Job title" },
  { key: "company", label: "Company" },
  { key: "sender_name", label: "Your name" },
] as const;

export type MergeKey = (typeof MERGE_FIELDS)[number]["key"];
export type MergeData = Partial<Record<MergeKey, string | null>>;

const FIELD = /\{\{\s*([a-z_]+)\s*(?:\|([^{}]*))?\}\}/gi;

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Older campaigns wrote {{firstName}}. */
const normaliseKey = (name: string) =>
  name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase() as MergeKey;

function fill(template: string, data: MergeData, finish: (value: string) => string): string {
  return template.replace(FIELD, (whole, name: string, fallback?: string) => {
    const key = normaliseKey(name);
    if (!MERGE_FIELDS.some((f) => f.key === key)) return whole;
    return finish((data[key]?.trim() || fallback?.trim()) ?? "");
  });
}

const TAG = /<[^>]*>/g;
const SPLIT_FIELD = /\{(?:<[^>]*>)*\{(?:<[^>]*>|[^{}<])*\}(?:<[^>]*>)*\}/g;

/**
 * Making half a field bold puts tags inside it: {{<b>first</b>_name}}. Moves
 * them to just after the field, so that it is still filled in.
 */
function untangle(html: string): string {
  return html.replace(SPLIT_FIELD, (whole) => whole.replace(TAG, "") + (whole.match(TAG) ?? []).join(""));
}

/** Fills merge fields in HTML. Values are escaped, so a name cannot add markup. Null leaves it as it is written. */
export function mergeHtml(html: string, data: MergeData | null): string {
  if (!data) return html;
  // The fallback sits in HTML already, so undo its escaping before redoing it.
  return fill(untangle(html), data, (v) =>
    escapeHtml(
      v.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&"),
    ),
  );
}

/** Fills merge fields in a subject line, and keeps it to one line. Null leaves the fields as they are written. */
export function mergeSubject(subject: string, data: MergeData | null): string {
  return (data ? fill(subject, data, (v) => v) : subject).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Everything written in double braces, as it reads on the page. */
function fieldsIn(text: string): Array<{ name: string; hasFallback: boolean }> {
  return [...text.replace(TAG, "").matchAll(/\{\{([^{}]*)\}\}/g)].map(([, inner]) => {
    const [name, ...fallback] = inner.split("|");
    return { name: name.trim(), hasFallback: fallback.join("|").trim() !== "" };
  });
}

/**
 * Field names used in the text that we do not know: a typo the author should
 * fix, because it would be sent as it is, braces and all.
 */
export function unknownMergeFields(...texts: string[]): string[] {
  const names = texts.flatMap(fieldsIn).map((f) => f.name);
  return [...new Set(names.filter((name) => !MERGE_FIELDS.some((f) => f.key === normaliseKey(name))))];
}

/** The fields that leave a gap when a contact has no value: used somewhere without a fallback. */
export function fieldsWithoutFallback(...texts: string[]): MergeKey[] {
  const keys = texts.flatMap(fieldsIn).filter((f) => !f.hasFallback).map((f) => normaliseKey(f.name));
  return MERGE_FIELDS.map((f) => f.key).filter((key) => keys.includes(key));
}
