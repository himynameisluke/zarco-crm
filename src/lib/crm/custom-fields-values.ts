import { formatDateShort } from "@/lib/format";
import { plainAmount } from "@/lib/numbers";

// Reading, checking and showing the extra fields a workspace adds to its
// records. Pure: the database side is in custom-fields.ts.

export type CustomEntity = "contact" | "organization" | "deal";
export type CustomFieldType = "text" | "number" | "date" | "select" | "checkbox";

export type CustomField = {
  id: string;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
};

export type CustomValue = string | number | boolean | null;
export type CustomValues = Record<string, CustomValue>;

export const CUSTOM_FIELD_TYPES: Array<{ value: CustomFieldType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "select", label: "Choose from a list" },
  { value: "checkbox", label: "Yes or no" },
];

/** The name of a field's control in a form. */
export const customInputName = (key: string) => `custom.${key}`;

/** Checks one typed value. Empty is fine and means "nothing". */
export function readCustomValue(field: CustomField, input: string): { value: CustomValue } | { error: string } {
  const text = input.trim();
  if (field.type === "checkbox") return { value: /^(true|yes|y|1|on)$/i.test(text) };
  if (!text) return { value: null };
  if (field.type === "number") {
    const size = text.replace(/^([£$€]?)\s*[-\u2212]/, "$1");
    const minus = size !== text;
    // Spreadsheets write long numbers as 1.5E+06.
    const number = /^\d+(\.\d+)?e[+-]?\d+$/i.test(size) ? size : plainAmount(size);
    if (number === null) return { error: "Enter a number, such as 1250 or 12.5" };
    return { value: minus ? -Number(number) : Number(number) };
  }
  if (field.type === "date") {
    const date = new Date(`${text}T00:00:00Z`);
    const real = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
    return real ? { value: text } : { error: "Enter a real date" };
  }
  if (field.type === "select") {
    const option = field.options.find((o) => o.toLowerCase() === text.toLowerCase());
    return option ? { value: option } : { error: "Choose one from the list" };
  }
  return text.length <= 2000 ? { value: text } : { error: "Keep this under 2000 characters" };
}

/**
 * The custom fields in a submitted form. `values` is ready to merge into the
 * record's `custom` column with mergeCustom: a field that was emptied is null,
 * and one that was not on the form is not there. `fieldErrors` is keyed by the
 * control's name, like every other form's, and is null when all is well.
 *
 * `existing` lets a record keep a choice that has since been taken off the list.
 */
export function parseCustomFields(
  fields: readonly CustomField[],
  formData: FormData,
  existing?: unknown,
): { values: CustomValues; fieldErrors: Record<string, string> | null } {
  const before = customValues(existing);
  const values: CustomValues = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const name = customInputName(field.key);
    // A tick box sends "false" from a hidden field and then "true" if ticked.
    const input = formData.getAll(name).at(-1);
    if (typeof input !== "string") continue;
    if (input !== "" && input === before[field.key]) {
      values[field.key] = input;
      continue;
    }
    const result = readCustomValue(field, input);
    if ("error" in result) errors[name] = result.error;
    else values[field.key] = result.value;
  }
  return { values, fieldErrors: Object.keys(errors).length ? errors : null };
}

/** What a record's `custom` column should hold after an edit. Empty values are not stored. */
export function mergeCustom(existing: unknown, changes: CustomValues): CustomValues {
  const merged = { ...customValues(existing), ...changes };
  return Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null && v !== ""));
}

/** A record's `custom` column, which the database types as unknown. */
export function customValues(custom: unknown): CustomValues {
  return custom && typeof custom === "object" && !Array.isArray(custom) ? (custom as CustomValues) : {};
}

/** A value as people read it, or null when there is none. */
export function customText(field: CustomField, value: CustomValue | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (field.type === "checkbox") return value ? "Yes" : "No";
  if (field.type === "date" && typeof value === "string") return formatDateShort(`${value}T12:00:00Z`);
  if (typeof value === "number") return value.toLocaleString("en-GB", { maximumFractionDigits: 10 });
  return String(value);
}

/** A value for a CSV. Dates and numbers stay as they are, so a spreadsheet can sort them. */
export function customCell(field: CustomField, value: CustomValue | undefined): string | number | null {
  if (typeof value === "number") return value;
  return field.type === "date" && typeof value === "string" ? value : customText(field, value);
}

/**
 * The name a new field's values are stored under. It comes from the label, and
 * stays the same when the label changes.
 */
export function customKey(label: string, taken: readonly string[]): string {
  const base =
    label
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field";
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

/** The choices typed one to a line: trimmed, no blanks, no repeats. */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const option = line.trim().slice(0, 100);
    if (!option || seen.has(option.toLowerCase())) continue;
    seen.add(option.toLowerCase());
    options.push(option);
  }
  return options.slice(0, 100);
}
