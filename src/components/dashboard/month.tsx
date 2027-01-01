import Link from "next/link";
import type { ReactNode } from "react";

import { Section } from "@/components/kit/page";
import { cn } from "@/lib/utils";

export type MonthFigure = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** The list this figure counts. */
  href: string;
  bad?: boolean;
};

/** How the month is going: one figure to a line, each opening the list behind it. */
export function MonthFigures({ title, figures }: { title: string; figures: MonthFigure[] }) {
  return (
    <Section
      title={title}
      flush
      action={
        <Link href="/reports" className="link text-[13px]">
          Reports
        </Link>
      }
    >
      <dl className="divide-y divide-line-soft border-t border-line-soft">
        {figures.map((f) => (
          <div key={f.label} className="relative grid grid-cols-[1fr_auto] items-baseline gap-x-3 px-4 py-2.5 hover:bg-canvas">
            <dt className="text-ink-2">
              <Link href={f.href} className="after:absolute after:inset-0">
                {f.label}
              </Link>
            </dt>
            <dd className={cn("t-num text-right text-[17px] font-semibold", f.bad && "text-crit-text")}>{f.value}</dd>
            {f.hint ? <dd className="col-span-2 text-[12.5px] text-ink-3">{f.hint}</dd> : null}
          </div>
        ))}
      </dl>
    </Section>
  );
}
