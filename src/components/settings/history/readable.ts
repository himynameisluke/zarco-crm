import { formatDateTime } from "@/lib/format";

// Turns the copy of a record kept in the audit log into something to read.
// The copy is whatever the table held, so this copes with any shape.

export type ReadableField = { label: string; value: string };

const SECRET = /token|secret|password|hash|enc$/i;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** "valuePence" as "Value pence", "created_at" as "Created at". */
export function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function text(key: string, value: unknown): string {
  if (SECRET.test(key)) return "(not shown)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number" && /pence$/i.test(key)) {
    return `£${(value / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (typeof value === "string") return ISO_TIME.test(value) ? formatDateTime(value) : value;
  if (typeof value === "object") return JSON.stringify(value, hideSecrets, 2);
  return String(value);
}

const hideSecrets = (key: string, value: unknown) => (SECRET.test(key) ? "(not shown)" : value);

/** The filled-in fields of a record, in the order they were stored. */
export function readableFields(before: Record<string, unknown>): ReadableField[] {
  return Object.entries(before)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([key, value]) => ({ label: fieldLabel(key), value: text(key, value) }));
}
