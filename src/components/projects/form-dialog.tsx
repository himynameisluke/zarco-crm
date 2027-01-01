"use client";

import type { ReactNode } from "react";
import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FormState } from "@/lib/forms";
import type { Option } from "@/lib/projects/labels";
import { useActionForm } from "@/lib/use-action-form";

type Errors = Record<string, string> | undefined;

/** A form in a window. Render it while it should be open; it starts empty each time. */
export function FormDialog({
  title,
  description,
  action,
  submitLabel,
  savedMessage,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  savedMessage: string;
  onClose: () => void;
  /** The fields, given what is wrong with each. */
  children: (errors: Errors) => ReactNode;
}) {
  const form = useActionForm(action, {
    onSuccess: () => {
      onClose();
      toast.success(savedMessage);
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <Dialog open onOpenChange={(open) => !open && !form.pending && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={form.onSubmit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children(errors)}
          {/* One wrong field says so itself. */}
          <FormError>{errors && Object.keys(errors).length === 1 ? null : form.state?.error}</FormError>
          <DialogFooter>
            <button type="button" className="btn" disabled={form.pending} onClick={onClose}>
              Cancel
            </button>
            <SubmitButton pending={form.pending}>{submitLabel}</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A labelled dropdown. With `empty`, its first option is that, and means none. */
export function SelectField({
  label,
  name,
  id = name,
  options,
  empty,
  defaultValue,
  error,
  hint,
  onChange,
  className,
}: {
  label: string;
  name: string;
  id?: string;
  options: Option[];
  empty?: string;
  defaultValue?: string | null;
  error?: string;
  hint?: ReactNode;
  onChange?: (value: string) => void;
  className?: string;
}) {
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint} className={className}>
      <select
        id={id}
        name={name}
        className="input"
        defaultValue={defaultValue ?? ""}
        aria-invalid={Boolean(error)}
        onChange={(e) => onChange?.(e.target.value)}
      >
        {empty ? <option value="">{empty}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
