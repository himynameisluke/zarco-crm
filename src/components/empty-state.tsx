import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { SunMark } from "@/components/brand/sun-mark";

type EmptyStateProps = {
  icon?: LucideIcon;
  /** What is missing, or what the reader can do: "No contacts yet". */
  title: string;
  description?: ReactNode;
  action?: ReactNode;
};

/**
 * A page or list with nothing in it. Say what belongs here and give the button
 * that adds the first one. When a filter is why it is empty, say that instead.
 */
export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-6 py-14 text-center">
      {Icon ? (
        <span className="grid size-12 place-items-center rounded-full bg-sky-soft text-link">
          <Icon size={22} strokeWidth={1.8} aria-hidden />
        </span>
      ) : (
        <SunMark size={44} />
      )}
      <div className="max-w-md space-y-1">
        <h3 className="text-[16px] font-semibold">{title}</h3>
        {description ? <div className="text-[14px] text-ink-3">{description}</div> : null}
      </div>
      {action ? <div className="flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
