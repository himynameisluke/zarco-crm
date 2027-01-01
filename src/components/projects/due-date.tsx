import { dueLabel } from "@/lib/dates/business";
import { formatDateShort } from "@/lib/format";
import { isLate } from "@/lib/projects/dates";
import { cn } from "@/lib/utils";

/** A due date with how far off it is, in red once it is late. Finished work is never late. */
export function DueDate({
  date,
  finished,
  none = "No date",
  className,
}: {
  date: Date | string | null;
  finished?: boolean;
  none?: string;
  className?: string;
}) {
  if (!date) return <span className={cn("text-ink-3", className)}>{none}</span>;
  const day = formatDateShort(date);
  const label = dueLabel(date);
  const late = !finished && isLate(date);
  return (
    <span className={cn("t-num", late && "font-semibold text-crit-text", className)}>
      {day}
      {finished || day.startsWith(label) ? null : ` (${label})`}
    </span>
  );
}
