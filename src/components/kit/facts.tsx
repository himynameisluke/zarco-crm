import type { ReactNode } from "react";

export type Fact = { label: string; value: ReactNode };

/**
 * Label and value pairs for the side of a detail page. Facts with no value are
 * left out, so a sparse record reads as short rather than as a column of dashes.
 */
export function Facts({ items }: { items: Array<Fact | null | undefined | false> }) {
  const shown = items.filter(
    (f): f is Fact => Boolean(f) && (f as Fact).value != null && (f as Fact).value !== "",
  );
  if (shown.length === 0) return <p className="text-[13.5px] text-ink-3">Nothing filled in yet.</p>;
  return (
    <dl className="grid grid-cols-[minmax(92px,auto)_1fr] gap-x-4 gap-y-2 text-[13.5px]">
      {shown.map((f, i) => (
        // A workspace can give a field of its own the name of one of ours.
        <div key={`${f.label} ${i}`} className="contents">
          <dt className="text-ink-3">{f.label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
