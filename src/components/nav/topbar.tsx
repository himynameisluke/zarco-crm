import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, type LucideIcon } from "lucide-react";

import { LinkTabs, type LinkTab } from "@/components/kit/link-tabs";
import { cn } from "@/lib/utils";

export type Crumb = { label: string; href?: string; icon?: LucideIcon };
export type TopbarTab = LinkTab;

type TopbarProps = {
  /** The trail to this page. The last one is the page's title. */
  crumbs: Crumb[];
  /** Views of the same page, or its sub-pages. Each one is a link. */
  tabs?: LinkTab[];
  /** Buttons for the page. At most one of them is `btn-primary`. */
  actions?: ReactNode;
};

/** The top of every page: where you are, and what you can do here. */
export function Topbar({ crumbs, tabs, actions }: TopbarProps) {
  const parents = crumbs.slice(0, -1);
  const title = crumbs.at(-1);

  return (
    <header className="shrink-0 border-b border-line bg-canvas">
      <div className="flex min-h-15 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
        {/* On a phone a record's name keeps some room, and its buttons go below it when they do not fit. */}
        <div className={cn("flex min-w-0 flex-1 items-center gap-1.5", parents.length > 0 && "max-sm:min-w-44")}>
          {parents.length > 0 ? (
            <nav aria-label="Breadcrumb" className="contents">
              {parents.map((c) => (
                <span key={c.label} className="hidden shrink-0 items-center gap-1.5 text-ink-3 sm:flex">
                  {c.href ? (
                    <Link href={c.href} className="max-w-64 truncate rounded font-medium hover:text-ink hover:underline">
                      {c.label}
                    </Link>
                  ) : (
                    <span className="max-w-64 truncate font-medium">{c.label}</span>
                  )}
                  <ChevronRight size={14} aria-hidden />
                </span>
              ))}
            </nav>
          ) : null}
          <h1
            className={
              parents.length > 0
                ? "min-w-0 truncate text-[15px] font-semibold"
                : // Room for the tails of g and y, which truncate would cut off.
                  "t-display min-w-0 truncate py-1 text-[21px]"
            }
          >
            {title?.label}
          </h1>
        </div>
        {actions ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {tabs ? (
        <div className="px-4 sm:px-6">
          <LinkTabs items={tabs} />
        </div>
      ) : null}
    </header>
  );
}
