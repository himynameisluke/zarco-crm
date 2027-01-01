import { BUSINESS_TIME_ZONE, businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { addDays, addMonths, endOfMonth, endOfWeek, formatWeekday, startOfMonth, startOfWeek, weekday } from "@/lib/dates/calendar";

// Due dates as people type them: "tomorrow", "fri", "3 feb", "next week".
// Dates are UK dates, and numbers are read day first.

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };

/** The position of a name or its short form: "tues" is 1. Three letters at least, so "m" is nothing. */
const named = (names: string[], word: string) =>
  word.length < 3 ? -1 : names.findIndex((n) => n.startsWith(word) || (word === "sept" && n === "september"));

const pad = (n: number) => String(n).padStart(2, "0");

function realDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year >= 2000 && year <= 2199
    ? date.toISOString().slice(0, 10)
    : null;
}

/** A day and month with the year left out means the next time it comes round. */
function dayAndMonth(day: number, month: number, year: string | undefined, today: string): string | null {
  if (year) return realDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const thisYear = Number(today.slice(0, 4));
  // Up to eight years on, for 29 February.
  for (let y = thisYear; y <= thisYear + 8; y++) {
    const date = realDate(y, month, day);
    if (date && date >= today) return date;
  }
  return null;
}

function parseDay(text: string, today: string): string | null {
  if (["today", "tod", "now", "tonight"].includes(text)) return today;
  if (["tomorrow", "tom", "tmr", "tmrw", "tomorow", "tommorow"].includes(text)) return addDays(today, 1);
  if (text === "day after tomorrow") return addDays(today, 2);
  if (text === "next week") return addDays(startOfWeek(today), 7);
  if (text === "next month") return addMonths(startOfMonth(today), 1);
  if (["this week", "end of week", "end of the week", "eow"].includes(text)) {
    // Friday, or today once Friday has gone.
    const friday = addDays(startOfWeek(today), 4);
    return friday < today ? endOfWeek(today) : friday;
  }
  if (["this month", "end of month", "end of the month", "eom", "month end"].includes(text)) return endOfMonth(today);

  const ahead = /^(?:in )?(\d{1,3}|[a-z]+) ?(d|day|days|w|wk|wks|week|weeks|m|month|months)$/.exec(text);
  if (ahead) {
    const count = /^\d/.test(ahead[1]) ? Number(ahead[1]) : NUMBERS[ahead[1]];
    if (count !== undefined) {
      if (ahead[2].startsWith("d")) return addDays(today, count);
      if (ahead[2].startsWith("w")) return addDays(today, count * 7);
      return addMonths(today, count);
    }
  }

  const weekdayName = /^(next |this |on )?([a-z]+)$/.exec(text);
  const day = weekdayName ? named(DAYS, weekdayName[2]) : -1;
  if (weekdayName && day >= 0) {
    if (weekdayName[1] === "next ") return addDays(startOfWeek(today), 7 + day);
    // "Friday" on a Friday means the next one: for today, people type today.
    const away = (day + 1 - weekday(today) + 7) % 7 || 7;
    return addDays(today, away);
  }

  const isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (isoDate) return realDate(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]));
  const slashes = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(text);
  if (slashes) return dayAndMonth(Number(slashes[1]), Number(slashes[2]), slashes[3], today);

  // An optional weekday in front is ignored: the date decides.
  const words = text.replace(/^([a-z]+) (?=\d)/, (all, w) => (named(DAYS, w) >= 0 ? "" : all));
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ?([a-z]+)(?: (\d{4}|\d{2}))?$/.exec(words);
  if (dayFirst && named(MONTHS, dayFirst[2]) >= 0) {
    return dayAndMonth(Number(dayFirst[1]), named(MONTHS, dayFirst[2]) + 1, dayFirst[3], today);
  }
  const monthFirst = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(words);
  if (monthFirst && named(MONTHS, monthFirst[1]) >= 0) {
    return dayAndMonth(Number(monthFirst[2]), named(MONTHS, monthFirst[1]) + 1, monthFirst[3], today);
  }
  const onlyDay = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/.exec(text);
  if (onlyDay) {
    for (let i = 0; i < 3; i++) {
      const [y, m] = addMonths(startOfMonth(today), i).split("-").map(Number);
      const date = realDate(y, m, Number(onlyDay[1]));
      if (date && date >= today) return date;
    }
  }
  return null;
}

/** "9am", "14:30", "at 2.30pm", "noon" off the end of what was typed. */
function splitTime(text: string): { day: string; time: string | null } | null {
  if (/(^| )(noon|midday)$/.test(text)) return { day: text.replace(/ ?(at )?(noon|midday)$/, ""), time: "12:00" };
  const match = /^(.*?)(?:^| )(?:at )?(\d{1,2})(?:([:.])(\d{2}))? ?(am|pm)?$/.exec(text);
  // A bare number is not a time: "3 feb 27" and "in 3" are about days.
  if (!match || (!match[5] && match[3] !== ":")) return { day: text, time: null };
  let hour = Number(match[2]);
  const minute = Number(match[4] ?? 0);
  if (match[5] && (hour < 1 || hour > 12)) return null;
  if (match[5] === "pm" && hour < 12) hour += 12;
  if (match[5] === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return { day: match[1].trim(), time: `${pad(hour)}:${pad(minute)}` };
}

export type DueText = {
  /** YYYY-MM-DD, or YYYY-MM-DDTHH:MM when a time was typed: what a date input would send. */
  value: string;
  /** What it was taken to mean: "Wed 3 Feb 2027", "Fri 8 Jan 2027, 14:30". */
  label: string;
};

/** Reads a typed due date. Null when it makes no sense, which the form should say. */
export function parseDueText(input: string, now: Date = new Date()): DueText | null {
  const text = input.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!text) return null;
  const iso = /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}$/.test(text) ? text.toUpperCase().replace("T", " ").toLowerCase() : text;
  const parts = splitTime(iso);
  if (!parts) return null;
  const today = businessDateString(now);
  const date = parts.day ? parseDay(parts.day, today) : parts.time ? today : null;
  if (!date) return null;
  return parts.time
    ? { value: `${date}T${parts.time}`, label: `${formatWeekday(date)}, ${parts.time}` }
    : { value: date, label: formatWeekday(date) };
}

/** The moment to store for a typed due date. No time means the end of the working day, 17:30. */
export function dueAtFromText(input: string, now: Date = new Date()): Date | null {
  const due = parseDueText(input, now);
  return due && parseBusinessDateTime(due.value);
}

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The time of day a task is due, or null for 17:30, which is what "no time given" is stored as. */
export function dueTime(dueAt: Date): string | null {
  const time = clock.format(dueAt);
  return time === "17:30" ? null : time;
}

/** The same time of day on another date, so that moving a 09:00 task to tomorrow keeps it at 09:00. */
export function moveDueTo(date: string, dueAt: Date | null): Date | null {
  const time = dueAt ? dueTime(dueAt) : null;
  return parseBusinessDateTime(time ? `${date}T${time}` : date);
}
