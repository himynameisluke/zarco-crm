"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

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

/**
 * A label, its control, and the hint or error that belongs to it. It tells
 * screen readers about both, whatever the control is, so no form has to.
 */
export function Field({ label, htmlFor, hint, error, optional, className, children }: FieldProps) {
  const root = useRef<HTMLDivElement>(null);
  const noteId = useId();
  const noted = Boolean(error || hint);

  // After every render, since the control inside may have been made afresh.
  useEffect(() => {
    const control = root.current?.querySelector(
      htmlFor ? `#${CSS.escape(htmlFor)}` : "input:not([type=hidden]), select, textarea, button",
    );
    if (!control) return;
    // A control can have a note of its own, such as the day a due date was taken to mean.
    const notes = (control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== noteId);
    if (noted) notes.push(noteId);
    if (notes.length > 0) control.setAttribute("aria-describedby", notes.join(" "));
    else control.removeAttribute("aria-describedby");
    if (!error) return;
    control.setAttribute("aria-invalid", "true");
    return () => control.removeAttribute("aria-invalid");
  });

  return (
    <div ref={root} className={cn("grid grid-cols-[minmax(0,1fr)] content-start gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-semibold text-ink-2">
        {label}
        {/* The space is for the name a screen reader reads out. */}
        {optional ? <span className="font-normal text-ink-4"> optional</span> : null}
      </label>
      {children}
      {error ? (
        <p id={noteId} role="alert" className="text-[12.5px] text-crit-text">
          {error}
        </p>
      ) : hint ? (
        <p id={noteId} className="text-[12.5px] text-ink-3">
          {hint}
        </p>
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

/**
 * Says so, and does nothing more, while its form is being sent. It is not
 * `disabled` then: that would drop the keyboard back at the top of the page.
 */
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
      aria-disabled={busy || undefined}
      onClick={(e) => busy && e.preventDefault()}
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
