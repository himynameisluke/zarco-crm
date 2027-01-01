import Link from "next/link";

import { SearchFilter } from "@/components/kit/list-filters";
import { SHOW, filterQuery, type InboxFilters, type Show } from "@/lib/email/filters";
import { cn } from "@/lib/utils";

/** What the inbox shows. Each choice is a link, so it can be bookmarked. */
export function FilterBar({ filters, hasMailbox }: { filters: InboxFilters; hasMailbox: boolean }) {
  const choices: [Show | null, string][] = [[null, "All"], ...(Object.entries(SHOW) as [Show, string][])];
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
      <SearchFilter placeholder="Search email" />
      <nav aria-label="Show" className="-mx-4 flex max-w-[100vw] gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        {choices.map(([show, label]) => (
          <FilterLink key={label} href={filterQuery(filters, { show, page: 1 })} active={filters.show === show}>
            {label}
          </FilterLink>
        ))}
      </nav>
      {hasMailbox ? (
        <nav aria-label="Whose email" className="flex gap-1 rounded-full bg-sunken p-0.5 sm:ml-auto">
          {(["mine", "everyone"] as const).map((who) => (
            <Link
              key={who}
              href={filterQuery(filters, { who, page: 1 })}
              aria-current={filters.who === who ? "true" : undefined}
              className={cn(
                "rounded-full px-3 py-1 text-[13px] font-medium pointer-coarse:py-2",
                filters.who === who ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink",
              )}
            >
              {who === "mine" ? "Mine" : "Everyone's"}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "shrink-0 rounded-full border px-3 py-1 text-[13px] font-medium whitespace-nowrap pointer-coarse:py-2",
        active ? "border-petal bg-petal-soft text-ink" : "border-line text-ink-3 hover:border-line-2 hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}
