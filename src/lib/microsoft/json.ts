// What people paste into an email or a meeting is not always text: a NUL from a
// PDF, or half of an emoji that was cut in two. Postgres refuses both, and one
// such message would stop everything after it. Pure.

/** Whether the JSON spells out anything that cannot be stored. Nearly never, so the slow way is only taken then. */
const SUSPECT = /\\u(0000|d[89a-f][0-9a-f]{2})/i;
const NUL = /\u0000/g;

export function parseJson<T>(text: string): T {
  if (!SUSPECT.test(text)) return JSON.parse(text) as T;
  return JSON.parse(text, (_, value) => (typeof value === "string" ? value.replace(NUL, "").toWellFormed() : value)) as T;
}
