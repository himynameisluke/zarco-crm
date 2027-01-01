import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The scrolling part of a page, under the <Topbar>. */
export function Page({
  children,
  width = "wide",
  className,
}: {
  children: ReactNode;
  /** `narrow` for forms and settings, `wide` for lists and dashboards, `full` edge to edge. */
  width?: "narrow" | "wide" | "full";
  className?: string;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div
        className={cn(
          width === "narrow" && "mx-auto max-w-3xl px-4 py-5 sm:px-6",
          width === "wide" && "mx-auto max-w-[1400px] px-4 py-5 sm:px-6",
          width === "full" && "h-full",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

type SectionProps = {
  title?: string;
  description?: ReactNode;
  /** A link or small button on the right of the heading. */
  action?: ReactNode;
  /** No padding inside, for a table or a list with its own. */
  flush?: boolean;
  className?: string;
  id?: string;
  children: ReactNode;
};

/** A card with a heading: the unit every detail page and dashboard is made of. */
export function Section({
  title,
  description,
  action,
  flush,
  className,
  id,
  children,
}: SectionProps) {
  return (
    <section id={id} className={cn("card overflow-hidden", className)}>
      {title || action ? (
        <div
          className={cn(
            "flex items-start justify-between gap-3 px-4 pt-3.5",
            flush ? "pb-3" : "pb-1",
          )}
        >
          <div className="min-w-0">
            {title ? <h2 className="text-[15px] font-semibold">{title}</h2> : null}
            {description ? <p className="text-[13px] text-ink-3">{description}</p> : null}
          </div>
          {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
        </div>
      ) : null}
      <div className={flush ? "" : "px-4 pt-2 pb-4"}>{children}</div>
    </section>
  );
}

/** Scrolls a table sideways on a narrow screen without moving the page. */
export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-x-auto", className)}>{children}</div>;
}
