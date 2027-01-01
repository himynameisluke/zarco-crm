"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

type MoreDetailsProps = {
  /** Whether it starts open. Turning true later, as when there is a mistake inside, opens it too. */
  open: boolean;
  className?: string;
  children: ReactNode;
};

/** The fields most people skip, folded away until wanted. Once open, only the person closes it. */
export function MoreDetails({ open, className, children }: MoreDetailsProps) {
  const [wanted, setWanted] = useState(open);
  const [shown, setShown] = useState(open);
  if (open !== wanted) {
    setWanted(open);
    if (open) setShown(true);
  }
  return (
    <details
      open={shown}
      onToggle={(e) => setShown(e.currentTarget.open)}
      className={cn("group border-t border-line-soft", className)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-4 font-semibold text-ink-2 hover:text-ink sm:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} aria-hidden className="transition-transform group-open:rotate-90" />
        More details
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-1 pb-5 sm:grid-cols-2 sm:px-5">{children}</div>
    </details>
  );
}
