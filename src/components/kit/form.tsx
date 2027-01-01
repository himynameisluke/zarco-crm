"use client";

import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type FieldProps = {
  label: string;
  /** The id of the control inside. */
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  /** Says "optional" beside the label. Use it instead of marking required fields. */
  optional?: boolean;
  className?: string;
  children: ReactNode;
};

/** A label, its control, and the hint or error that belongs to it. */
export function Field({ label, htmlFor, hint, error, optional, className, children }: FieldProps) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] content-start gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-semibold text-ink-2">
        {label}
        {optional ? <span className="ml-1.5 font-normal text-ink-4">optional</span> : null}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-[12.5px] text-crit-text">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12.5px] text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

/** What went wrong with the whole form. Renders nothing when there is nothing to say. */
export function FormError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-[13.5px] text-crit-text">
      {children}
    </p>
  );
}

type SubmitButtonProps = {
  children: ReactNode;
  pendingLabel?: string;
  /** For forms that submit with useActionForm, which useFormStatus cannot see. */
  pending?: boolean;
  tone?: "primary" | "plain" | "danger";
  className?: string;
  name?: string;
  value?: string;
};

/** Disabled, and says so, while its form is being sent. */
export function SubmitButton({
  children,
  pendingLabel = "Saving…",
  pending,
  tone = "primary",
  className,
  name,
  value,
}: SubmitButtonProps) {
  const status = useFormStatus();
  const busy = pending ?? status.pending;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={busy}
      className={cn(
        "btn",
        tone === "primary" && "btn-primary",
        tone === "danger" && "btn-danger",
        className,
      )}
    >
      {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
      {busy ? pendingLabel : children}
    </button>
  );
}
