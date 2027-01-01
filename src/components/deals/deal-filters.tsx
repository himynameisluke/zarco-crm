"use client";

import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";

import { DEAL_STAGES, DEAL_STAGE_LABELS, DEAL_TYPES, DEAL_TYPE_LABELS } from "@/app/(app)/deals/schema";
import { EntityPicker } from "@/components/kit/entity-picker";
import { SearchFilter, SelectFilter, useQueryFilter } from "@/components/kit/list-filters";
import type { EntityOption } from "@/lib/crm/search";
import { ATTENTION, CLOSE_PRESETS, parseRange, rangeParam } from "@/lib/deals/filters";
import { cn } from "@/lib/utils";

type DealFiltersProps = {
  owners: { value: string; label: string }[];
  tags: string[];
  company: EntityOption | null;
  /** The board already has a column per stage. */
  showStage: boolean;
  /** How many filters are on besides the search, for the button on a phone. */
  active: number;
};

export function DealFilters({ owners, tags, company, showStage, active }: DealFiltersProps) {
  const { set } = useQueryFilter();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 md:flex-none">
        <SearchFilter placeholder="Search deals" />
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="btn h-10 md:hidden"
      >
        <SlidersHorizontal size={15} aria-hidden />
        Filters{active ? ` (${active})` : ""}
      </button>
      <div
        className={cn(
          "w-full grid-cols-2 gap-2 md:flex md:w-auto md:flex-wrap [&_select]:w-full md:[&_select]:w-auto",
          open ? "grid" : "hidden",
        )}
      >
        <SelectFilter param="owner" label="Owner" anyLabel="Everyone's" options={owners} />
        <SelectFilter param="attention" label="Attention" anyLabel="Healthy or not" options={[...ATTENTION]} />
        <CloseDateFilter />
        {showStage ? (
          <SelectFilter
            param="stage"
            label="Stage"
            anyLabel="Any stage"
            options={[
              { value: "open", label: "All open" },
              { value: "closed", label: "Won and lost" },
              ...DEAL_STAGES.map((s) => ({ value: s, label: DEAL_STAGE_LABELS[s] })),
            ]}
          />
        ) : null}
        <SelectFilter
          param="type"
          label="Type"
          anyLabel="Any type"
          options={DEAL_TYPES.map((t) => ({ value: t, label: DEAL_TYPE_LABELS[t] }))}
        />
        {tags.length > 0 ? (
          <SelectFilter param="tag" label="Tag" anyLabel="Any tag" options={tags.map((t) => ({ value: t, label: t }))} />
        ) : null}
        <div className="col-span-2 md:w-48">
          <EntityPicker
            key={company?.id ?? "any"}
            kind="organization"
            defaultValue={company}
            placeholder="Any company"
            onChange={(c) => set({ company: c?.id ?? null })}
          />
        </div>
      </div>
    </div>
  );
}

function CloseDateFilter() {
  const { params, set } = useQueryFilter();
  const value = params.get("close") ?? "";
  const range = parseRange(value);
  const [choosing, setChoosing] = useState(false);
  const showDates = choosing || range !== null;

  const change = (from?: string, to?: string) => set({ close: from || to ? rangeParam({ from, to }) : null });
  return (
    <>
      <select
        aria-label="Close date"
        className="input w-auto"
        value={showDates ? "dates" : value}
        onChange={(e) => {
          const dates = e.target.value === "dates";
          setChoosing(dates);
          if (!dates) set({ close: e.target.value || null });
        }}
      >
        <option value="">Closing any time</option>
        {CLOSE_PRESETS.map((p) => (
          <option key={p.value} value={p.value}>
            {p.value === "none" || p.value === "overdue" ? p.label : `Closing ${p.label.toLowerCase()}`}
          </option>
        ))}
        <option value="dates">Between dates…</option>
      </select>
      {showDates ? (
        <div className="col-span-2 flex items-center gap-1.5">
          <input
            type="date"
            aria-label="Closing from"
            className="input w-full md:w-36"
            defaultValue={range?.from}
            max={range?.to}
            onChange={(e) => change(e.target.value, range?.to)}
          />
          <span className="text-ink-3">to</span>
          <input
            type="date"
            aria-label="Closing by"
            className="input w-full md:w-36"
            defaultValue={range?.to}
            min={range?.from}
            onChange={(e) => change(range?.from, e.target.value)}
          />
        </div>
      ) : null}
    </>
  );
}
