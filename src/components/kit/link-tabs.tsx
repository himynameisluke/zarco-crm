import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export type LinkTab = {
  id: string;
  label: string;
  href: string;
  active?: boolean;
  count?: number;
  icon?: LucideIcon;
};

/**
 * One row of tabs. Each is a link, so a tab can be bookmarked, opened in a new
 * window and reached with the back button. Scrolls sideways when it runs out
 * of room rather than wrapping.
 */
export function LinkTabs({ items, label = "Views" }: { items: LinkTab[]; label?: string }) {
  return (
    <nav aria-label={label} className="-mb-px flex gap-5 overflow-x-auto [scrollbar-width:none]">
      {items.map((t) => {
        const Icon = t.icon;
        return (
          <Link
            key={t.id}
            href={t.href}
            aria-current={t.active ? "page" : undefined}
            className={cn(
              "flex h-10 shrink-0 items-center gap-1.5 border-b-2 text-[13.5px] font-medium whitespace-nowrap",
              t.active
                ? "border-petal text-ink"
                : "border-transparent text-ink-3 hover:border-line hover:text-ink",
            )}
          >
            {Icon ? <Icon size={15} aria-hidden /> : null}
            {t.label}
            {t.count !== undefined ? (
              <span className="t-num rounded-full bg-sunken px-1.5 text-[12px] text-ink-3">{t.count}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
