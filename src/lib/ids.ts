import { notFound } from "next/navigation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/**
 * The id in a page's URL. Shows the 404 page for anything that is not a UUID,
 * which Postgres would otherwise reject with an error.
 */
export function idParam(value: string): string {
  if (!isUuid(value)) notFound();
  return value;
}

/** One value from searchParams. `?q=a&q=b` arrives as an array; take the first. */
export function oneParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
