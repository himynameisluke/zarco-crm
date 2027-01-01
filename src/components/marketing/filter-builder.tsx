"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";

import type { FilterKey, ListFilters } from "@/lib/marketing/filters";
import type { FilterOptions } from "@/lib/marketing/lists";

import { MultiPick } from "./multi-pick";

/** Half-finished filters are kept here as typed. The server refuses them until they are complete. */
export type DraftFilters = { [K in FilterKey]?: unknown };

const LABELS: Record<FilterKey, string> = {
  stages: "Stage",
  tags: "Tagged",
  customer: "Customer",
  openDeal: "Open deal",
  lastContacted: "Last contacted",
  openedWithin: "Opened an email",
  owners: "Owner",
  leadSources: "Came from",
  companyKinds: "Kind of company",
  companyTags: "Company tagged",
  industries: "Industry",
  place: "Country or city",
};
const KEYS = Object.keys(LABELS) as FilterKey[];

const STARTS_AS: DraftFilters = {
  customer: true,
  openDeal: true,
  lastContacted: { when: "before", days: 30 } satisfies ListFilters["lastContacted"],
  openedWithin: 30,
  place: "",
};

/** Builds the filters of a live list, one row each. */
export function FilterBuilder({
  value,
  onChange,
  options,
}: {
  value: DraftFilters;
  onChange: (filters: DraftFilters) => void;
  options: FilterOptions;
}) {
  // The order they were added in, so a row does not jump when it changes.
  const [order, setOrder] = useState<FilterKey[]>(KEYS.filter((k) => value[k] !== undefined));
  const set = (key: FilterKey, next: unknown) => onChange({ ...value, [key]: next });

  function add(key: FilterKey) {
    setOrder([...order, key]);
    set(key, STARTS_AS[key] ?? []);
  }
  function remove(key: FilterKey) {
    setOrder(order.filter((k) => k !== key));
    const next = { ...value };
    delete next[key];
    onChange(next);
  }

  return (
    <div className="grid gap-2">
      {order.map((key, i) => (
        <div key={key} className="flex items-start gap-2 rounded-lg border border-line bg-canvas py-2.5 pr-1.5 pl-3">
          <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-[130px_1fr] sm:items-center">
            <p className="text-[13px] font-semibold text-ink-2">
              {i > 0 ? <span className="mr-1 font-normal text-ink-4">and</span> : null}
              {LABELS[key]}
            </p>
            <Control filterKey={key} value={value[key]} onChange={(v) => set(key, v)} options={options} />
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label={`Remove the filter on ${LABELS[key].toLowerCase()}`}
            onClick={() => remove(key)}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      {order.length < KEYS.length ? (
        <select
          className="input w-full sm:w-56"
          aria-label="Add a filter"
          value=""
          onChange={(e) => e.target.value && add(e.target.value as FilterKey)}
        >
          <option value="">{order.length === 0 ? "Add a filter…" : "Add another filter…"}</option>
          {KEYS.filter((k) => !order.includes(k)).map((k) => (
            <option key={k} value={k}>
              {LABELS[k]}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

function Control({
  filterKey: key,
  value,
  onChange,
  options,
}: {
  filterKey: FilterKey;
  value: unknown;
  onChange: (value: unknown) => void;
  options: FilterOptions;
}): ReactNode {
  const label = LABELS[key];
  switch (key) {
    case "customer":
    case "openDeal":
      return (
        <select
          className="input w-auto justify-self-start"
          aria-label={label}
          value={value ? "yes" : "no"}
          onChange={(e) => onChange(e.target.value === "yes")}
        >
          <option value="yes">{key === "customer" ? "Is a customer" : "They or their company have one"}</option>
          <option value="no">{key === "customer" ? "Is not a customer" : "They and their company have none"}</option>
        </select>
      );
    case "place":
      return (
        <input
          className="input"
          aria-label={label}
          value={String(value ?? "")}
          maxLength={200}
          placeholder="Leeds, Manchester"
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "openedWithin":
      return (
        <span className="flex flex-wrap items-center gap-2 text-[13.5px]">
          in the last <Days value={value} onChange={onChange} label={label} /> days
        </span>
      );
    case "lastContacted": {
      const current = (value ?? { when: "never" }) as { when: string; days?: number };
      return (
        <span className="flex flex-wrap items-center gap-2 text-[13.5px]">
          <select
            className="input w-auto"
            aria-label={label}
            value={current.when}
            onChange={(e) =>
              onChange(e.target.value === "never" ? { when: "never" } : { when: e.target.value, days: current.days ?? 30 })
            }
          >
            <option value="before">Not in the last</option>
            <option value="within">In the last</option>
            <option value="never">Never</option>
          </select>
          {current.when === "never" ? null : (
            <>
              <Days value={current.days} onChange={(days) => onChange({ ...current, days })} label="Days" /> days
            </>
          )}
        </span>
      );
    }
    default:
      return <MultiPick label={label} options={options[key]} value={value as string[]} onChange={onChange} />;
  }
}

function Days({ value, onChange, label }: { value: unknown; onChange: (days: number | null) => void; label: string }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={3650}
      aria-label={label}
      className="input t-num w-20"
      value={typeof value === "number" ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? null : Number.parseInt(e.target.value, 10))}
    />
  );
}
