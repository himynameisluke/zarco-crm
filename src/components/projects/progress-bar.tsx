import { cn } from "@/lib/utils";

/** How far along a project is. Says "No tasks yet" when there is nothing to work it out from. */
export function ProgressBar({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className="text-[13px] text-ink-3">No tasks yet</span>;
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span aria-hidden className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-sunken">
        <span className="block h-full rounded-full bg-link" style={{ width: `${value}%` }} />
      </span>
      <span className="t-num w-9 shrink-0 text-right text-[13px]">{value}%</span>
    </span>
  );
}
