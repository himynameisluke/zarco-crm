"use client";

import { useTransition, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

/** Does one small thing that can be undone, and says what happened. For the rest use ConfirmButton. */
export function ActionButton({
  action,
  className = "btn",
  ariaLabel,
  title,
  children,
}: {
  /** A server action, already bound to its arguments. */
  action: () => Promise<{ error?: string; message?: string } | void>;
  className?: string;
  ariaLabel?: string;
  title?: string;
  children: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      title={title}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await action();
          if (result?.error) toast.error(result.error);
          else if (result?.message) toast.success(result.message);
        })
      }
    >
      {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : children}
    </button>
  );
}
