import { addDays } from "@/lib/dates/calendar";

// Where everything goes on the timeline, in whole days from its left edge. No
// database and no pixels here.

export type TimelineInput = {
  id: string;
  /** YYYY-MM-DD, like every date here. */
  startDate: string | null;
  endDate: string | null;
  milestones: { id: string; dueDate: string }[];
};

export type TimelineRow = {
  id: string;
  /** Null when it has no dates, or they are off the edge. */
  bar: { from: number; to: number } | null;
  milestones: { id: string; at: number }[];
};

const MARGIN = 14;
/** One stray date must not stretch the page over a century. */
const FURTHEST = 5 * 366;

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export function timelineLayout(projects: TimelineInput[], today: string) {
  const dates = projects.flatMap((p) => [p.startDate, p.endDate, ...p.milestones.map((m) => m.dueDate)]);
  const near = dates.filter(
    (day): day is string => day !== null && Math.abs(dayNumber(day) - dayNumber(today)) <= FURTHEST,
  );
  const sorted = [today, ...near].sort();
  // Whole months, so that the first label has its month under it.
  const first = `${addDays(sorted[0], -MARGIN).slice(0, 7)}-01`;
  const last = addDays(sorted[sorted.length - 1], MARGIN);
  const at = (day: string) => dayNumber(day) - dayNumber(first);
  const length = at(last) + 1;
  const visible = (day: number) => day >= 0 && day < length;

  const months: { at: number; label: string }[] = [];
  for (let month = first; month <= last; month = `${addDays(month, 31).slice(0, 7)}-01`) {
    months.push({ at: at(month), label: MONTH.format(new Date(month)) });
  }

  const rows: TimelineRow[] = projects.map((p) => {
    const from = p.startDate ?? p.endDate;
    const to = p.endDate ?? p.startDate;
    const onPage = from && to && at(to) >= 0 && at(from) < length;
    return {
      id: p.id,
      bar: onPage ? { from: Math.max(0, at(from)), to: Math.min(length, at(to) + 1) } : null,
      milestones: p.milestones
        .map((m) => ({ id: m.id, at: at(m.dueDate) }))
        .filter((m) => visible(m.at)),
    };
  });

  return { length, today: at(today), months, rows };
}
