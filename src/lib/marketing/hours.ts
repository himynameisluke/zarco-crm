import { businessDateTimeInput, businessHour, parseBusinessDateTime } from "@/lib/dates/business";

// Sequences write to people on weekdays between 9:00 and 17:00, UK time. Pure.

export const OPENS = 9;
export const CLOSES = 17;

const isWeekday = (day: string) => ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

const dayAfter = (day: string) => {
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
};

/** The UK date and time on the clock at an instant. */
const wallClock = (instant: Date) => businessDateTimeInput(instant).split("T") as [day: string, time: string];

const at = (day: string, time: string) => parseBusinessDateTime(`${day}T${time}`) as Date;

export function isWorkingTime(instant: Date): boolean {
  const hour = businessHour(instant);
  return isWeekday(wallClock(instant)[0]) && hour >= OPENS && hour < CLOSES;
}

/** This instant if it is in working hours, otherwise when they next start. */
export function nextWorkingTime(instant: Date): Date {
  if (isWorkingTime(instant)) return instant;
  let [day] = wallClock(instant);
  const opening = (d: string) => at(d, `${String(OPENS).padStart(2, "0")}:00`);
  while (!isWeekday(day) || opening(day) < instant) day = dayAfter(day);
  return opening(day);
}

/** The same time of day, this many working days later. Zero means as soon as working hours allow. */
export function afterWorkingDays(instant: Date, days: number): Date {
  const start = nextWorkingTime(instant);
  if (days <= 0) return start;
  let [day] = wallClock(start);
  const [, time] = wallClock(start);
  for (let left = days; left > 0; ) {
    day = dayAfter(day);
    if (isWeekday(day)) left -= 1;
  }
  return at(day, time);
}
