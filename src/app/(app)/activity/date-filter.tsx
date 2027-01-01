"use client";

import { useState } from "react";

import { useQueryFilter } from "@/components/kit/list-filters";

/** A date that filters the list, kept in the address as ?from= or ?to=. */
export function DateFilter({ param, label }: { param: "from" | "to"; label: string }) {
  const { params, set } = useQueryFilter();
  const current = params.get(param) ?? "";
  const [value, setValue] = useState(current);
  // "Clear" and the back button change the address without us.
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setValue(current);
  }

  return (
    <label className="flex items-center gap-1.5 text-[13px] text-ink-3">
      {label}
      <input
        type="date"
        className="input w-auto"
        value={value}
        min="2000-01-01"
        max="2999-12-31"
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          // Typing a year gives 0002, 0020 and 0202 on the way to 2026.
          if (!next || next >= "2000") set({ [param]: next || null });
        }}
      />
    </label>
  );
}
