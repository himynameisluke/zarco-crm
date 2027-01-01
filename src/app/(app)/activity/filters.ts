import { businessDateString, parseBusinessDateTime } from "@/lib/dates/business";
import { isUuid, oneParam } from "@/lib/ids";
import type { TimelineFilter, TimelineItem } from "@/lib/timeline/queries";

// What the activity page's address means. Pure: the page and its CSV both read it.

export const KINDS: Record<string, { label: string; types: TimelineItem["type"][] }> = {
  note: { label: "Notes", types: ["note"] },
  call: { label: "Calls", types: ["call"] },
  meeting: { label: "Meetings", types: ["meeting"] },
  email: { label: "Emails", types: ["email"] },
  change: { label: "Stage and status", types: ["status_change"] },
  task: { label: "Tasks done", types: ["task_completed"] },
  quote: { label: "Quotes", types: ["quote_sent", "quote_viewed", "quote_accepted"] },
  project: { label: "Milestones and risks", types: ["milestone_completed", "risk_raised", "risk_resolved"] },
};

export const SOURCES: Record<TimelineItem["source"], string> = {
  manual: "Typed in",
  system: "Recorded by the CRM",
  email_sync: "Email",
  calendar_sync: "Calendar",
  granola: "Granola",
  mcp: "AI assistant",
};

export type ActivityParams = Record<string, string | string[] | undefined>;

export type ActivityFilter = {
  /** What to ask getTimeline for. */
  filter: TimelineFilter;
  /** The parts of the address that were understood, for links to other pages of the same list. */
  query: Record<string, string>;
};

const has = (object: object, key: string | undefined): key is string => key !== undefined && Object.hasOwn(object, key);

/** A date in the address as the moment that day, or the one after it, starts in the UK. */
function startOfDay(day: string | undefined, plus = 0): Date | undefined {
  if (!day || !/^2\d{3}-\d\d-\d\d$/.test(day) || !parseBusinessDateTime(day)) return undefined;
  const date = new Date(Date.parse(day) + plus * 86_400_000).toISOString().slice(0, 10);
  return parseBusinessDateTime(`${date}T00:00`) ?? undefined;
}

/** Anything that makes no sense is left out, so an old or mistyped address still opens. */
export function readActivityFilter(params: ActivityParams): ActivityFilter {
  const [who, kind, source, from, to] = ["who", "kind", "source", "from", "to"].map((name) => oneParam(params[name]));
  const filter: TimelineFilter = {};
  const query: Record<string, string> = {};
  if (isUuid(who)) {
    filter.authorId = who;
    query.who = who;
  }
  if (has(KINDS, kind)) {
    filter.types = KINDS[kind].types;
    query.kind = kind;
  }
  if (has(SOURCES, source)) {
    filter.source = source as TimelineItem["source"];
    query.source = source;
  }
  filter.from = startOfDay(from);
  if (from && filter.from) query.from = from;
  filter.until = startOfDay(to, 1);
  if (to && filter.until) query.to = to;
  return { filter, query };
}

/** The items under the UK day they happened on, in the order they came. */
export function groupByDay(items: TimelineItem[]): Array<{ day: string; items: TimelineItem[] }> {
  const days: Array<{ day: string; items: TimelineItem[] }> = [];
  for (const item of items) {
    const day = businessDateString(item.occurredAt);
    if (days.at(-1)?.day === day) days.at(-1)?.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

/** "Today", "Yesterday", "Thursday 31 December", with the year when it is not this one. */
export function dayHeading(day: string, now = new Date()): string {
  const today = businessDateString(now);
  if (day === today) return "Today";
  if (Date.parse(today) - Date.parse(day) === 86_400_000) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(",", "");
}

// Made once: making one takes far longer than using it, and the export asks for thousands of times.
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

/** The time of day in the UK, "14:05". */
export const clockTime = (at: Date): string => clock.format(at);
