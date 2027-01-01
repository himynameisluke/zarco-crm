"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import { formatMoney, formatMoneyCompact } from "@/lib/format";
import { axisTicks } from "@/lib/reports/scale";
import { cn } from "@/lib/utils";

export type ColumnSeries = { label: string; tone: "main" | "second" | "light" };
export type Column = {
  /** Under the column: "Jan". */
  label: string;
  /** In full, for the tooltip: "Jan 2027". */
  name: string;
  /** One per series, in pence. */
  values: number[];
  /** Lines for the tooltip, one per series: "£12,500 from 3 deals". */
  notes: string[];
  /** The deals behind it. */
  href: string;
};

const FILL = { main: "fill-(--chart-1)", second: "fill-(--chart-2)", light: "fill-(--chart-3)" };
const SWATCH = { main: "bg-(--chart-1)", second: "bg-(--chart-2)", light: "bg-(--chart-3)" };

const HEIGHT = 220;
const TOP = 22;
const BOTTOM = 26;
const LEFT = 52;
const GAP = 2;
const BAR = 24;

/** A bar with a rounded top and a square foot. */
function barPath(x: number, y: number, width: number, height: number, rounded: boolean): string {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x} ${y + height}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + width - r}Q${x + width} ${y} ${x + width} ${y + r}V${y + height}Z`;
}

type ColumnChartProps = {
  /** What a screen reader calls it. The sentence above the chart says what it shows. */
  label: string;
  series: ColumnSeries[];
  columns: Column[];
  /** Side by side, or on top of each other when they are parts of a whole. */
  stacked?: boolean;
  currency: string;
};

/** Money over time. Hover, tap or tab to a column to read it, and press it to see the deals. */
export function ColumnChart({ label, series, columns, stacked, currency }: ColumnChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const tallest = Math.max(0, ...columns.map((c) => (stacked ? sum(c.values) : Math.max(...c.values))));
  const ticks = axisTicks(tallest);
  const top = ticks.at(-1) || 1;
  const plot = HEIGHT - TOP - BOTTOM;
  const y = (value: number) => TOP + plot - (value / top) * plot;
  const slot = (width - LEFT) / columns.length;
  const across = stacked ? 1 : series.length;
  const bar = Math.max(3, Math.min(BAR, (slot * 0.72 - GAP * (across - 1)) / across));
  // Leave labels out rather than let them run into each other.
  const every = Math.ceil(44 / slot);
  const shown = active === null ? null : columns[active];

  return (
    <div>
      {series.length > 1 ? (
        <ul aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 pb-2 text-[12.5px] text-ink-2">
          {series.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-[3px]", SWATCH[s.tone])} />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div ref={box} className="relative" onPointerLeave={() => setActive(null)}>
        {/* Until it has been measured, the viewBox makes it fit whatever room there is. */}
        <svg
          viewBox={`0 0 ${width} ${HEIGHT}`}
          height={HEIGHT}
          role="group"
          aria-label={label}
          className="block w-full"
        >
          {ticks.map((tick) => (
            <g key={tick} aria-hidden>
              <line x1={LEFT} x2={width} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "stroke-line-2" : "stroke-line-soft"} />
              <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end" className="t-num fill-ink-3 text-[11.5px]">
                {formatMoneyCompact(tick, currency)}
              </text>
            </g>
          ))}
          {columns.map((column, i) => {
            const centre = LEFT + slot * (i + 0.5);
            const left = centre - (bar * across + GAP * (across - 1)) / 2;
            let base = 0;
            const last = column.values.findLastIndex((v) => v > 0);
            return (
              <Link
                key={column.name}
                href={column.href}
                aria-label={`${column.name}: ${series.map((s, n) => `${s.label.toLowerCase()} ${column.notes[n]}`).join(", ")}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="outline-offset-[-2px]"
              >
                {/* The whole slot answers, not only the bar. */}
                <rect
                  x={LEFT + slot * i}
                  y={TOP}
                  width={slot}
                  height={plot + BOTTOM}
                  className={active === i ? "fill-(--hover)" : "fill-transparent"}
                />
                {column.values.map((value, n) => {
                  if (value <= 0) return null;
                  const foot = base;
                  if (stacked) base += value;
                  const tall = y(foot) - y(foot + value);
                  // A sliver has no room for the gap above it.
                  const height = Math.max(1, stacked && n < last && tall > GAP * 2 ? tall - GAP : tall);
                  return (
                    <path
                      key={series[n].label}
                      d={barPath(
                        stacked ? left : left + n * (bar + GAP),
                        y(foot) - height,
                        bar,
                        height,
                        !stacked || n === last,
                      )}
                      className={FILL[series[n].tone]}
                    />
                  );
                })}
                {i % every === 0 ? (
                  <text
                    // The last one would otherwise run off the edge.
                    x={Math.min(centre, width - column.label.length * 3.4)}
                    y={HEIGHT - 8}
                    textAnchor="middle"
                    className="fill-ink-3 text-[11.5px]"
                  >
                    {column.label}
                  </text>
                ) : null}
              </Link>
            );
          })}
        </svg>
        {shown && active !== null ? (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-0 z-10 w-max max-w-64 rounded-lg bg-surface px-3 py-2 text-[12.5px] shadow-pop",
              active < columns.length / 2 ? "translate-x-2" : "-translate-x-[calc(100%+8px)]",
            )}
            // Follows the column, so it cannot be a class.
            style={{ left: LEFT + slot * (active + 0.5) }}
          >
            <p className="pb-1 font-semibold">{shown.name}</p>
            {series.map((s, n) => (
              <p key={s.label} className="t-num flex items-center gap-1.5 text-ink-2">
                <span className={cn("size-2.5 shrink-0 rounded-[3px]", SWATCH[s.tone])} />
                {s.label}: {shown.notes[n]}
              </p>
            ))}
            {stacked && series.length > 1 ? (
              <p className="t-num pt-1 text-ink-3">{formatMoney(sum(shown.values), currency)} in all</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
