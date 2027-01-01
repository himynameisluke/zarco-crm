/**
 * Business-local calendar dates (pure — no server-only, no DB).
 *
 * Zarco operates on UK time, but every date stamp in the app was derived
 * via toISOString(), i.e. the UTC calendar day. Between 23:00 and 00:00
 * UTC in summer (BST) that is *yesterday* from the business's point of
 * view — a deal won at 00:30 on the 3rd got closeDate = the 2nd.
 *
 * Single-workspace-timezone is a deliberate simplification for an
 * internal-only UK tool; a per-workspace timezone column can replace
 * BUSINESS_TIME_ZONE if that ever changes.
 */

export const BUSINESS_TIME_ZONE = "Europe/London";

// Making a formatter takes about fifty times longer than using one, and a list
// of a thousand deals asks for the date several thousand times.
const dayFormats = new Map<string, Intl.DateTimeFormat>();
function dayFormat(timeZone: string): Intl.DateTimeFormat {
  let format = dayFormats.get(timeZone);
  if (!format) {
    // en-CA formats as YYYY-MM-DD.
    format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormats.set(timeZone, format);
  }
  return format;
}

/** YYYY-MM-DD for the given instant in the business timezone. */
export function businessDateString(
  instant: Date = new Date(),
  timeZone: string = BUSINESS_TIME_ZONE,
): string {
  return dayFormat(timeZone).format(instant);
}

/** How far ahead of UTC the zone is at this instant, in milliseconds. */
function zoneOffset(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, Number(p.value)]),
  );
  const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return local - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant a UK wall-clock time means: what a date or datetime-local input
 * submits ("2027-07-15" or "2027-07-15T09:00"). `new Date(value)` reads it in
 * the server's zone, which is UTC, so every summer time came out an hour late.
 * A date with no time means the end of that working day, 17:30.
 * Returns null for anything that is not a real date.
 */
export function parseBusinessDateTime(
  value: unknown,
  timeZone: string = BUSINESS_TIME_ZONE,
): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const [hour, minute] = match[4] ? [Number(match[4]), Number(match[5])] : [17, 30];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) {
    return null;
  }
  // The offset can differ between the first guess and the answer on the two
  // days a year the clocks change, so work it out twice.
  const guess = wall - zoneOffset(new Date(wall), timeZone);
  return new Date(wall - zoneOffset(new Date(guess), timeZone));
}

/** An instant as the value of a datetime-local input, in UK time. */
export function businessDateTimeInput(
  instant: Date | null | undefined,
  timeZone: string = BUSINESS_TIME_ZONE,
): string {
  if (!instant) return "";
  return new Date(instant.getTime() + zoneOffset(instant, timeZone)).toISOString().slice(0, 16);
}

/** The hour of the day in the UK, 0-23. */
export function businessHour(instant: Date = new Date(), timeZone: string = BUSINESS_TIME_ZONE): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(instant),
  );
}

/** Whole calendar days from today (UK) to a date: 0 today, 1 tomorrow, -1 yesterday. */
export function daysUntil(date: Date | string, now: Date = new Date()): number {
  const target = typeof date === "string" ? date.slice(0, 10) : businessDateString(date);
  return Math.round((Date.parse(target) - Date.parse(businessDateString(now))) / 86_400_000);
}

/** A due date as people say it: "today", "tomorrow", "in 4 days", "3 days late", "12 Mar". */
export function dueLabel(date: Date | string | null | undefined, now: Date = new Date()): string {
  if (!date) return "no date";
  const days = daysUntil(date, now);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "1 day late";
  if (days < 0) return `${-days} days late`;
  if (days < 7) return `in ${days} days`;
  const day = typeof date === "string" ? new Date(`${date.slice(0, 10)}T12:00:00Z`) : date;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    day: "numeric",
    month: "short",
    ...(days > 300 ? { year: "numeric" } : {}),
  }).format(day);
}
