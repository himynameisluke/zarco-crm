import type { LicenceProduct } from "@/lib/db/schema";
import { metricLabel, productLabel, usageLabel, usagePercent } from "@/lib/licensing/labels";
import { cn } from "@/lib/utils";

const FILL: Record<LicenceProduct["state"], string> = {
  ok: "bg-link",
  warning: "bg-warn",
  grace: "bg-high",
  exceeded: "bg-crit",
};
const TEXT: Record<LicenceProduct["state"], string> = {
  ok: "text-ink-3",
  warning: "text-warn-text",
  grace: "text-high-text",
  exceeded: "text-crit-text",
};
const WORDS: Record<LicenceProduct["state"], string> = {
  ok: "",
  warning: "nearly full",
  grace: "over limit",
  exceeded: "limit reached",
};

/** Used against the limit: the numbers, a thin bar, and a word when it is not fine. */
export function UsageBar({ product: p, size = "small" }: { product: LicenceProduct; size?: "small" | "large" }) {
  const percent = usagePercent(p);
  const n = (value: number) => value.toLocaleString("en-GB");
  return (
    <div className={size === "small" ? "min-w-36" : ""}>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className={cn("truncate", size === "large" && "text-[14px] font-medium")}>
          {productLabel(p.product)}
          {size === "large" ? <span className="font-normal text-ink-3">, {metricLabel(p.metric)}</span> : null}
        </span>
        <span className="t-num whitespace-nowrap">
          {n(p.used)} <span className="text-ink-3">of {n(p.limit)}</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label={`${productLabel(p.product)} usage`}
        aria-valuemin={0}
        aria-valuemax={p.limit}
        aria-valuenow={Math.min(p.used, p.limit)}
        aria-valuetext={usageLabel(p)}
        className={cn("mt-1 w-full overflow-hidden rounded-full bg-sunken", size === "small" ? "h-1.5" : "h-2")}
      >
        <div className={cn("h-full rounded-full", FILL[p.state])} style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      {p.state !== "ok" || p.blocked || size === "large" ? (
        <p className={cn("mt-0.5 text-[12.5px]", p.blocked ? "text-crit-text" : TEXT[p.state])}>
          {p.blocked ? "Switched off in the portal" : [`${percent}%`, WORDS[p.state]].filter(Boolean).join(", ")}
        </p>
      ) : null}
    </div>
  );
}
