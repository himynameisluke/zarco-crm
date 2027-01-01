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

/** Fills merge fields in HTML. Values are escaped, so a name cannot add markup. */
export function mergeHtml(html: string, data: MergeData): string {
  // The fallback sits in HTML already, so undo its escaping before redoing it.
  return fill(html, data, (v) =>
    escapeHtml(
      v.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&"),
    ),
  );
}

/** Fills merge fields in a subject line, and keeps it to one line. */
export function mergeSubject(subject: string, data: MergeData): string {
  return fill(subject, data, (v) => v).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Field names used in the text that we do not know: a typo the author should fix. */
export function unknownMergeFields(...texts: string[]): string[] {
  const unknown = new Set<string>();
  for (const text of texts) {
    for (const [, name] of text.matchAll(FIELD)) {
      if (!MERGE_FIELDS.some((f) => f.key === normaliseKey(name))) unknown.add(name);
    }
  }
  return [...unknown];
}
