import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** No yellow: that is for the next thing to do, and a status is not one. */
export type Tone = "neutral" | "info" | "ok" | "warn" | "high" | "crit";

const CLASS: Record<Tone, string> = {
  neutral: "",
  info: "--info",
  ok: "--ok",
  warn: "--warn",
  high: "--high",
  crit: "--danger",
};

/** A short status word. The words carry the meaning; the colour only backs them up. */
export function Pill({
  tone = "neutral",
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={cn("chip", CLASS[tone], className)} title={title}>
      {children}
    </span>
  );
}

/** A tag somebody typed. Quieter than a status. */
export function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[22px] items-center rounded-md border border-line px-1.5 text-[12px] text-ink-3">
      {children}
    </span>
  );
}
