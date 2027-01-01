"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

/** `key` stays the same while a phase is renamed or moved. */
export type PhaseDraft = { key: string; name: string };

/** Saved phases as drafts. The server and the browser have to give them the same keys. */
export const phaseDrafts = (names: string[]): PhaseDraft[] => names.map((name, i) => ({ key: `phase-${i}`, name }));

/** A list with the item at `from` moved one place up or down. */
export function moved<T>(list: T[], from: number, by: -1 | 1): T[] {
  const next = [...list];
  next.splice(from + by, 0, ...next.splice(from, 1));
  return next;
}

/** Phases in order, to rename, move, add to and remove from. */
export function PhaseList({
  phases,
  onChange,
}: {
  phases: PhaseDraft[];
  onChange: (phases: PhaseDraft[]) => void;
}) {
  return (
    <>
      <ol className="grid gap-2">
        {phases.map((phase, i) => {
          const called = phase.name.trim() || `phase ${i + 1}`;
          return (
            <li key={phase.key} className="flex items-center gap-1">
              <span aria-hidden className="t-num w-6 shrink-0 text-[13px] text-ink-3">
                {i + 1}
              </span>
              <input
                aria-label={`Name of phase ${i + 1}`}
                className="input"
                value={phase.name}
                // A new one is ready to be named.
                autoFocus={phase.name === ""}
                onChange={(e) =>
                  onChange(phases.map((p) => (p.key === phase.key ? { ...p, name: e.target.value } : p)))
                }
              />
              <RowButtons
                called={called}
                first={i === 0}
                last={i === phases.length - 1}
                onMove={(by) => onChange(moved(phases, i, by))}
                onRemove={() => onChange(phases.filter((p) => p.key !== phase.key))}
              />
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn mt-3" onClick={() => onChange([...phases, { key: crypto.randomUUID(), name: "" }])}>
        <Plus size={15} aria-hidden />
        Add phase
      </button>
    </>
  );
}

/** Up, down and remove, for a row of a list. */
export function RowButtons({
  called,
  first,
  last,
  onMove,
  onRemove,
}: {
  called: string;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const className = "btn btn-ghost btn-icon";
  return (
    <span className="flex shrink-0">
      <button
        type="button"
        className={className}
        disabled={first}
        aria-label={`Move ${called} up`}
        onClick={() => onMove(-1)}
      >
        <ArrowUp size={15} aria-hidden />
      </button>
      <button
        type="button"
        className={className}
        disabled={last}
        aria-label={`Move ${called} down`}
        onClick={() => onMove(1)}
      >
        <ArrowDown size={15} aria-hidden />
      </button>
      <button type="button" className={className} aria-label={`Remove ${called}`} onClick={onRemove}>
        <Trash2 size={15} aria-hidden />
      </button>
    </span>
  );
}
