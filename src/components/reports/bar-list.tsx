import Link from "next/link";
import type { ReactNode } from "react";

export type Bar = {
  key: string;
  label: string;
  /** Its length. */
  value: number;
  /** A part of it to draw darker, from the left. */
  part?: number;
  /** What the bar says, in words: "£12,500 from 3 deals". */
  text: ReactNode;
  href?: string;
};

/**
 * Lengths to compare, with the figure written beside each one. Given a `part`,
 * the dark end is that part of the whole.
 */
export function BarList({ bars, legend }: { bars: Bar[]; legend?: { part: string; rest: string } }) {
  const longest = Math.max(1, ...bars.map((b) => b.value));
  const percent = (n: number) => `${(Math.max(0, n) / longest) * 100}%`;
  return (
    <div>
      {legend ? (
        <ul aria-hidden className="flex gap-4 pb-2 text-[12.5px] text-ink-2">
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-(--chart-1)" />
            {legend.part}
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-(--chart-3)" />
            {legend.rest}
          </li>
        </ul>
      ) : null}
      <ul className="space-y-2.5">
        {bars.map((b) => (
          <li key={b.key} className="relative -mx-2 rounded-md px-2 py-0.5 has-[a]:hover:bg-canvas">
            <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
              {b.href ? (
                <Link href={b.href} className="min-w-0 truncate font-medium after:absolute after:inset-0">
                  {b.label}
                </Link>
              ) : (
                <span className="min-w-0 truncate font-medium">{b.label}</span>
              )}
              <span className="t-num shrink-0 text-[13px] text-ink-2">{b.text}</span>
            </div>
            <svg aria-hidden width="100%" height="12" className="mt-1 block">
              {/* Square at the foot and round at the end: the second shape covers the corners. */}
              <rect width={percent(b.value)} height="12" rx="4" className={b.part === undefined ? "fill-(--chart-1)" : "fill-(--chart-3)"} />
              <rect width={`min(6px, ${percent(b.value)})`} height="12" className={b.part === undefined ? "fill-(--chart-1)" : "fill-(--chart-3)"} />
              {b.part ? <rect width={percent(b.part)} height="12" className="fill-(--chart-1) stroke-surface" /> : null}
            </svg>
          </li>
        ))}
      </ul>
    </div>
  );
}
