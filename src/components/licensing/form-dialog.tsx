"use client";

import { useState, type ReactNode } from "react";

import { FormError, SubmitButton } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FormState } from "@/lib/forms";
import { useActionForm } from "@/lib/use-action-form";

type FormAction = (state: FormState, data: FormData) => Promise<FormState>;

type FormDialogProps = {
  /** What is on the button that opens it. */
  trigger: ReactNode;
  triggerClassName?: string;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  action: FormAction;
  /** Open from the start, for a link that leads straight to the form. */
  startOpen?: boolean;
  /** Runs when it worked, after the dialog has closed. */
  onDone?: () => void;
  /** The fields, given the errors from the last try. */
  children: (errors: Record<string, string>) => ReactNode;
};

/** A button that opens a short form. It stays open, with what was typed, until the action works. */
export function FormDialog({ trigger, triggerClassName = "btn", startOpen = false, ...dialog }: FormDialogProps) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button type="button" className={triggerClassName} onClick={() => setOpen(true)}>
        {trigger}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogForm {...dialog} close={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

// Apart from the button, so that it starts afresh each time the dialog opens.
function DialogForm({
  title,
  description,
  submitLabel,
  action,
  onDone,
  close,
  children,
}: Omit<FormDialogProps, "trigger" | "triggerClassName" | "startOpen"> & { close: () => void }) {
  const { state, pending, onSubmit } = useActionForm(action, {
    onSuccess: () => {
      close();
      onDone?.();
    },
  });
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription render={<div />}>{description}</DialogDescription> : null}
      </DialogHeader>
      {children(state?.fieldErrors ?? {})}
      {state?.fieldErrors ? null : <FormError>{state?.error}</FormError>}
      <DialogFooter>
        <button type="button" className="btn" disabled={pending} onClick={close}>
          Cancel
        </button>
        <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
      </DialogFooter>
    </form>
  );
}
