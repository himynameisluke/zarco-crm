import Link from "next/link";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";

import type { Check } from "@/lib/marketing/checks";

/** What to put right before sending, worst first. */
export function Checklist({ checks }: { checks: Check[] }) {
  if (checks.length === 0) {
    return (
      <p className="flex items-center gap-2 text-[13.5px]">
        <CircleCheck size={17} className="shrink-0 text-ok-text" aria-hidden />
        Everything looks right.
      </p>
    );
  }
  const sorted = [...checks].sort((a, b) => Number(a.level === "warn") - Number(b.level === "warn"));
  return (
    <ul className="grid gap-3">
      {sorted.map((c) => (
        <li key={c.title} className="flex items-start gap-2 text-[13.5px]">
          {c.level === "stop" ? (
            <CircleAlert size={17} className="mt-0.5 shrink-0 text-crit-text" aria-label="Must be put right" />
          ) : (
            <TriangleAlert size={17} className="mt-0.5 shrink-0 text-warn-text" aria-label="Worth a look" />
          )}
          <div className="min-w-0">
            <p className="font-semibold [overflow-wrap:anywhere]">{c.title}</p>
            {c.detail ? <p className="text-ink-3">{c.detail}</p> : null}
            {c.fix ? (
              <Link href={c.fix.href} className="link">
                {c.fix.label}
              </Link>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
