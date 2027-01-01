"use client";

import { useId, useOptimistic, useTransition } from "react";
import { toast } from "sonner";

import { changeField, type Listed } from "./actions";

type InlineSelectProps = {
  entity: Listed;
  id: string;
  field: "owner" | "stage";
  label: string;
  value: string | null;
  options: Array<{ value: string; label: string }>;
};

/** A stage, kind or owner that is changed where it stands. Saves straight away. */
export function InlineSelect({ entity, id, field, label, value, options }: InlineSelectProps) {
  const inputId = useId();
  const [shown, setShown] = useOptimistic(value ?? "");
  const [pending, startTransition] = useTransition();

  function change(next: string) {
    startTransition(async () => {
      setShown(next);
      const result = await changeField({ entity, ids: [id], field, value: next || null, expected: value }).catch(() => ({
        error: "That did not save. Try again.",
      }));
      if (result.error) toast.error(result.error);
    });
  }

  return (
    <div className="grid content-start gap-1">
      <label htmlFor={inputId} className="text-[12.5px] text-ink-3">
        {label}
      </label>
      <select
        id={inputId}
        aria-busy={pending}
        className="input w-full"
        value={shown}
        onChange={(e) => change(e.target.value)}
      >
        {field === "owner" ? <option value="">Nobody</option> : null}
        {/* A value from before the list was written, or an owner who has left. */}
        {shown && !options.some((o) => o.value === shown) ? (
          <option value={shown}>{field === "owner" ? "Someone who has left" : shown}</option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
