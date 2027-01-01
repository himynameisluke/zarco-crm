"use client";

import Link from "next/link";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";

import { SearchFilter, SelectFilter, useQueryFilter } from "@/components/kit/list-filters";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string };
export type ListFilter = { param: string; label: string; anyLabel: string; options: Option[] };

type ListToolbarProps = {
  searchPlaceholder: string;
  filters: ListFilter[];
  /** For a phone, where there are no headings to click. */
  sorts: Option[];
  sort: string;
  /** How many of the filters are on, not counting the search. */
  active: number;
  /** Where "Clear" goes. Left out when there is nothing to clear. */
  clearHref?: string;
  children?: React.ReactNode;
};

/** Search and filters above a list. On a phone the filters fold away behind one button. */
export function ListToolbar({ searchPlaceholder, filters, sorts, sort, active, clearHref, children }: ListToolbarProps) {
  const [open, setOpen] = useState(false);
  const { set } = useQueryFilter();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <SearchFilter placeholder={searchPlaceholder} />
      <button type="button" className="btn sm:hidden" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal size={15} aria-hidden /> Filters{active ? ` (${active})` : ""}
      </button>
      <div className={cn("w-full grid-cols-2 gap-2 sm:contents [&_select]:max-sm:w-full", open ? "grid" : "hidden")}>
        {filters.map((f) => (
          <SelectFilter key={f.param} {...f} />
        ))}
        <select
          aria-label="Order"
          className="input w-auto sm:hidden"
          value={sort}
          onChange={(e) => set({ sort: e.target.value, dir: null })}
        >
          {sorts.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {clearHref ? (
        <Link href={clearHref} className="btn btn-ghost">
          Clear
        </Link>
      ) : null}
      {children}
    </div>
  );
}
