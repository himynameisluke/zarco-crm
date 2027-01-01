"use client";

import { useState } from "react";

import { useQueryFilter } from "@/components/kit/list-filters";
import { PERIODS, type PeriodKey } from "@/lib/reports/period";

type PeriodPickerProps = {
  period: PeriodKey;
  from: string;
  to: string;
  /** Only worth asking about when deals are in more than one. */
  currencies: string[];
  currency: string;
};

/** The one set of filters for the whole page. */
export function PeriodPicker({ period, from, to, currencies, currency }: PeriodPickerProps) {
  const { set, pending } = useQueryFilter();
  const [custom, setCustom] = useState(period === "custom");
  return (
    <div aria-busy={pending} className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Period"
        className="input w-auto"
        value={custom ? "custom" : period}
        onChange={(e) => {
          const chosen = e.target.value;
          setCustom(chosen === "custom");
          // Start from the dates already showing.
          set(chosen === "custom" ? { period: chosen, from, to } : { period: chosen, from: null, to: null });
        }}
      >
        {PERIODS.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
        <option value="custom">Choose dates…</option>
      </select>
      {custom ? (
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="From"
            className="input w-40"
            defaultValue={from}
            onChange={(e) => e.target.value && set({ period: "custom", from: e.target.value, to })}
          />
          <span className="text-ink-3">to</span>
          <input
            type="date"
            aria-label="To"
            className="input w-40"
            defaultValue={to}
            onChange={(e) => e.target.value && set({ period: "custom", from, to: e.target.value })}
          />
        </div>
      ) : null}
      {currencies.length > 1 ? (
        <select
          aria-label="Currency"
          className="input w-auto"
          value={currency}
          onChange={(e) => set({ currency: e.target.value })}
        >
          {currencies.map((c) => (
            <option key={c} value={c}>
              Deals in {c}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
