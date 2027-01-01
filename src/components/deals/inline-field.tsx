"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { Loader2, Pencil } from "lucide-react";

import { updateDealField, type InlineField } from "@/app/(app)/deals/actions";

type InlineFieldProps = {
  dealId: string;
  field: InlineField;
  label: string;
  /** The value as the box takes it: "12500.50", "2027-02-03", an id, or "". */
  value: string;
  /** How it reads when it is not being changed. */
  children: ReactNode;
  type?: "date" | "text";
  /** A list to choose from, in place of a box. */
  options?: { value: string; label: string }[];
  hint?: string;
  placeholder?: string;
};

/** A fact about a deal that can be changed where it stands. Enter saves, Escape puts it back. */
export function DealField({ dealId, field, label, value, children, type = "text", options, hint, placeholder }: InlineFieldProps) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function save(next: string) {
    if (next.trim() === value) {
      setEditing(false);
      return;
    }
    setError(undefined);
    startTransition(async () => {
      const result = await updateDealField(dealId, field, value, next.trim()).catch(() => ({
        error: "That did not save. Try again.",
      }));
      if (result.error) setError(result.error);
      else setEditing(false);
    });
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setError(undefined);
          setEditing(true);
        }}
        aria-label={`Change ${label.toLowerCase()}`}
        className="group -mx-1.5 -my-0.5 inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-sunken pointer-coarse:min-h-10"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        <Pencil
          size={12}
          aria-hidden
          className="shrink-0 text-ink-4 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
        />
      </button>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        save(String(new FormData(e.currentTarget).get("value") ?? ""));
      }}
      onKeyDown={(e) => e.key === "Escape" && !pending && setEditing(false)}
      className="grid gap-1.5"
    >
      {options ? (
        <select name="value" aria-label={label} defaultValue={value} autoFocus disabled={pending} className="input">
          {options.some((o) => o.value === value) ? null : (
            <option value="" disabled>
              Choose…
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          name="value"
          type={type}
          aria-label={label}
          aria-invalid={Boolean(error)}
          defaultValue={value}
          placeholder={placeholder}
          inputMode={type === "text" ? "decimal" : undefined}
          autoComplete="off"
          autoFocus
          onFocus={(e) => type === "text" && e.target.select()}
          disabled={pending}
          className="input"
        />
      )}
      {error ? (
        <p role="alert" className="text-[12.5px] text-crit-text">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12.5px] text-ink-3">{hint}</p>
      ) : null}
      <div className="flex gap-1.5">
        <button type="submit" className="btn btn-sm pointer-coarse:h-10" disabled={pending}>
          {pending ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}
          Save
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost pointer-coarse:h-10"
          disabled={pending}
          onClick={() => setEditing(false)}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
