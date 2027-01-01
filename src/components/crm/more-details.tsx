import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** The fields most people skip, folded away until wanted. Open when something in them needs attention. */
export function MoreDetails({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-t border-line-soft">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-4 font-semibold text-ink-2 hover:text-ink sm:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} aria-hidden className="transition-transform group-open:rotate-90" />
        More details
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-1 pb-5 sm:grid-cols-2 sm:px-5">{children}</div>
    </details>
  );
}
