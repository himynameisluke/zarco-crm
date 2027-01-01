"use client";

import { X } from "lucide-react";

import { cn } from "@/lib/utils";

type Option = { value: string; label: string };

/** Few enough to show them all as buttons. */
const SHOW_ALL = 8;

/** Chooses any number from a list: buttons for a short one, a dropdown and chips for a long one. */
export function MultiPick({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  // A value that was chosen once and is in use no longer must still be seen, and removable.
  const gone = value.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v }));
  const all = [...options, ...gone];

  if (all.length === 0) return <p className="text-[13px] text-ink-3">There are none of these in the CRM yet.</p>;

  if (all.length <= SHOW_ALL) {
    return (
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {all.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.value)}
              className={cn(
                "btn btn-sm",
                on && "border-link bg-link-soft text-link-hover hover:bg-link-soft",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((v) => {
        const text = all.find((o) => o.value === v)?.label ?? v;
        return (
          <span key={v} className="chip --info pr-1">
            {text}
            <button
              type="button"
              aria-label={`Remove ${text}`}
              onClick={() => toggle(v)}
              className="grid size-5 place-items-center rounded-full hover:bg-surface pointer-coarse:size-8"
            >
              <X size={12} />
            </button>
          </span>
        );
      })}
      <select
        className="input w-auto max-w-full"
        aria-label={label}
        value=""
        onChange={(e) => e.target.value && toggle(e.target.value)}
      >
        <option value="">{value.length > 0 ? "Or…" : "Choose…"}</option>
        {all
          .filter((o) => !value.includes(o.value))
          .map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
      </select>
    </div>
  );
}
