"use client";

import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type ConfirmButtonProps = {
  /** A server action, already bound to its arguments. Return `{ error }` to keep the dialog open. */
  action: () => Promise<{ error?: string } | void>;
  /** The question, naming the thing: "Delete Acme Ltd?" */
  title: string;
  /** What will happen, including what goes with it and whether it can be undone. */
  description: ReactNode;
  /** The verb on the button that does it: "Delete company". */
  confirmLabel: string;
  /** The way out, when "Cancel" could be taken for the thing itself: "Keep sending", "Keep invite". */
  cancelLabel?: string;
  tone?: "danger" | "primary";
  /** Holds back the button that does it, while the dialog is still finding out what would happen. */
  confirmDisabled?: boolean;
  successMessage?: string;
  /** The button that opens the dialog. */
  className?: string;
  ariaLabel?: string;
  children: ReactNode;
};

/** Anything that deletes, sends or cannot be undone goes through this. */
export function ConfirmButton({
  action,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  confirmDisabled = false,
  successMessage,
  className = "btn",
  ariaLabel,
  children,
}: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function run() {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result?.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      if (successMessage) toast.success(successMessage);
    });
  }

  return (
    <>
      <button type="button" className={className} aria-label={ariaLabel} onClick={() => setOpen(true)}>
        {children}
      </button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription render={<div />}>{description}</DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={() => setOpen(false)}>
              {cancelLabel}
            </button>
            <button
              type="button"
              className={cn("btn", tone === "danger" ? "btn-danger" : "btn-primary")}
              disabled={pending || confirmDisabled}
              onClick={run}
            >
              {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
              {confirmLabel}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
