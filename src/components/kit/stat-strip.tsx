import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Stat = {
  label: string;
  value: ReactNode;
  /** One short line of context: what it is compared with, or what it leaves out. */
  hint?: ReactNode;
  href?: string;
  /** Only for a figure that is good or bad news in itself. */
  tone?: "ok" | "warn" | "crit";
};

const TONE = { ok: "text-ok-text", warn: "text-warn-text", crit: "text-crit-text" };

/** Two to five headline figures in one card. */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl
      className={cn(
        "card grid grid-cols-2 gap-px overflow-hidden bg-line-soft sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]",
        className,
      )}
    >
      {stats.map((s) => (
        <div
          key={s.label}
          // On a phone there are two in a row, so the last of an odd number takes the whole of its own.
          className={cn("relative bg-surface px-4 py-3 max-sm:last:odd:col-span-2", s.href && "hover:bg-canvas")}
        >
          <dt className="text-[13px] text-ink-3">
            {s.href ? (
              <Link href={s.href} className="after:absolute after:inset-0">
                {s.label}
              </Link>
            ) : (
              s.label
            )}
          </dt>
          <dd className={cn("t-num text-[22px] leading-8 font-semibold", s.tone && TONE[s.tone])}>
            {s.value}
          </dd>
          {s.hint ? <dd className="text-[12.5px] text-ink-3">{s.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
