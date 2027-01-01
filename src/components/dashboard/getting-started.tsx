import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";

import { Section } from "@/components/kit/page";
import type { SetupStep } from "@/lib/reports/home";

import { hideGettingStarted } from "./actions";

/** The first few things to set up. Each ticks itself off, and the list goes when they are all done. */
export function GettingStarted({ steps }: { steps: SetupStep[] }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <Section
      title="Getting started"
      description={`${done} of ${steps.length} done`}
      flush
      action={
        <form action={hideGettingStarted}>
          <button type="submit" className="btn btn-sm btn-ghost pointer-coarse:h-10">
            Hide this
          </button>
        </form>
      }
    >
      <ol className="divide-y divide-line-soft border-t border-line-soft">
        {steps.map((s) => (
          <li key={s.key} className="relative flex items-center gap-3 px-4 py-3">
            <span
              aria-hidden
              className={
                s.done
                  ? "grid size-6 shrink-0 place-items-center rounded-full bg-ok-text text-surface"
                  : "size-6 shrink-0 rounded-full border-2 border-line-2"
              }
            >
              {s.done ? <Check size={14} strokeWidth={3} /> : null}
            </span>
            <div className="min-w-0 flex-1">
              {s.done ? (
                <p className="text-ink-3">
                  {s.label} <span className="sr-only">(done)</span>
                </p>
              ) : (
                <>
                  <Link href={s.href} className="font-semibold after:absolute after:inset-0 hover:underline">
                    {s.label}
                  </Link>
                  <p className="text-[13px] text-ink-3">{s.detail}</p>
                </>
              )}
            </div>
            {s.done ? null : <ChevronRight size={16} className="shrink-0 text-ink-4" aria-hidden />}
          </li>
        ))}
      </ol>
    </Section>
  );
}
