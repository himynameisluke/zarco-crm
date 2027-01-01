"use client";

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";

import type { Score } from "@/lib/crm/score";

import { explainScore } from "./actions";

type ScoreBadgeProps = {
  contactId: string;
  score: number;
  /** The reasons, if the page has them. Otherwise they are fetched when it opens. */
  parts?: Score["parts"];
  /** Says "Score" in front, where no column heading does. */
  labelled?: boolean;
};

/** A contact's score. Hover, tap or press Enter to see how it is made up. */
export function ScoreBadge({ contactId, score, parts, labelled }: ScoreBadgeProps) {
  const [fresh, setFresh] = useState<Score | "failed">();
  const shown: Score | undefined = parts ? { score, parts } : fresh === "failed" ? undefined : fresh;
  const value = shown?.score ?? score;

  function onOpenChange(open: boolean) {
    if (!open || parts || (fresh && fresh !== "failed")) return;
    explainScore(contactId).then(
      (result) => setFresh(result ?? "failed"),
      () => setFresh("failed"),
    );
  }

  return (
    <Popover.Root onOpenChange={onOpenChange}>
      <Popover.Trigger
        openOnHover
        delay={250}
        aria-label={`Score ${value} out of 100. Show why`}
        className="t-num -ml-1.5 inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold hover:bg-sunken pointer-coarse:h-10"
      >
        {labelled ? <span className="font-normal text-ink-3">Score</span> : null}
        <span className="h-1.5 w-8 overflow-hidden rounded-full bg-line" aria-hidden>
          <span className="block h-full rounded-full bg-link" style={{ width: `${value}%` }} />
        </span>
        {value}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} className="z-50">
          <Popover.Popup className="w-72 rounded-lg bg-surface p-3.5 text-[13px] shadow-pop outline-none">
            <Popover.Title className="font-semibold">Score {value} out of 100</Popover.Title>
            {shown ? (
              <dl className="mt-2 grid gap-2">
                {shown.parts.map((p) => (
                  <div key={p.label} className="grid grid-cols-[1fr_auto] gap-x-3">
                    <dt>{p.label}</dt>
                    <dd className="t-num text-right text-ink-2">
                      {p.points} of {p.max}
                    </dd>
                    <dd className="col-span-2 text-[12.5px] text-ink-3">{p.reason}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-1 text-ink-3">{fresh === "failed" ? "Could not work it out. Try again." : "Working it out…"}</p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
