"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";

/**
 * Changes one or more query parameters and goes back to page 1. Filters live
 * in the URL, so a filtered list can be bookmarked, shared and saved as a view.
 */
export function useQueryFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  function set(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  }

  return { params, set, pending };
}

/** Searches as you type, a moment after you stop. */
export function SearchFilter({ placeholder, param = "q" }: { placeholder: string; param?: string }) {
  const { params, set, pending } = useQueryFilter();
  const current = params.get(param) ?? "";
  const [value, setValue] = useState(current);
  // The address can change without us: a "Clear" link, a saved view, the back
  // button. Show what it says then, but not while it catches up with typing.
  const [seen, setSeen] = useState(current);
  const [sent, setSent] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if (current !== sent) {
      setSent(current);
      setValue(current);
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function change(next: string) {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setSent(next.trim());
      set({ [param]: next.trim() || null });
    }, 300);
  }

  return (
    <div className="input w-full sm:w-72">
      {pending ? (
        <Loader2 size={15} className="shrink-0 animate-spin text-ink-4" aria-hidden />
      ) : (
        <Search size={15} className="shrink-0 text-ink-4" aria-hidden />
      )}
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => change(e.target.value)}
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => change("")} className="text-ink-4">
          <X size={15} />
        </button>
      ) : null}
    </div>
  );
}

/** A dropdown that filters the list. The empty option means "any". */
export function SelectFilter({
  param,
  label,
  anyLabel,
  options,
}: {
  param: string;
  label: string;
  anyLabel: string;
  options: Array<{ value: string; label: string }>;
}) {
  const { params, set } = useQueryFilter();
  return (
    <select
      aria-label={label}
      className="input w-auto"
      value={params.get(param) ?? ""}
      onChange={(e) => set({ [param]: e.target.value || null })}
    >
      <option value="">{anyLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
