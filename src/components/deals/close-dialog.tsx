"use client";

import { useId, useState, type FormEvent } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/kit/form";
import { businessDateString } from "@/lib/dates/business";
import { moneyField } from "@/lib/forms";
import { LOST_REASONS } from "@/lib/reports/lost-reason";

export type CloseDetails = { closeDate: string; lostChoice: string; lostDetail: string; value: string };

type CloseDialogProps = {
  /** What is being closed: a deal's name, or "12 deals". */
  subject: string;
  to: "won" | "lost";
  /** Asks for the value as well, when a deal is won without one. */
  askValue?: boolean;
  onCancel: () => void;
  onConfirm: (details: CloseDetails) => void;
};

/** What we need to know before a deal is won or lost. Closing it changes nothing. */
export function CloseDialog({ subject, to, askValue, onCancel, onConfirm }: CloseDialogProps) {
  const id = useId();
  const today = businessDateString();
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // The dialog can sit inside another form as far as React is concerned.
    e.stopPropagation();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const details = {
      closeDate: text("closeDate"),
      lostChoice: text("lostChoice"),
      lostDetail: text("lostDetail"),
      value: text("value"),
    };
    const found: Record<string, string> = {};
    if (!details.closeDate) found.closeDate = "Enter the day it closed";
    else if (details.closeDate > today) found.closeDate = "This cannot be in the future";
    if (to === "lost" && !details.lostChoice) found.lostChoice = "Choose the closest reason";
    const value = moneyField.safeParse(details.value);
    if (!value.success) found.value = value.error.issues[0].message;
    setErrors(found);
    const first = ["lostChoice", "value", "closeDate"].find((name) => found[name]);
    if (first) e.currentTarget.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    else onConfirm(details);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Mark {subject} as {to}
          </DialogTitle>
          <DialogDescription>
            {to === "won"
              ? "It counts towards the month it closed in."
              : "The reason feeds the report on why deals are lost."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {to === "lost" ? (
            <>
              <Field label="Reason" htmlFor={`${id}-reason`} error={errors.lostChoice}>
                <select
                  id={`${id}-reason`}
                  name="lostChoice"
                  defaultValue=""
                  autoFocus
                  aria-invalid={Boolean(errors.lostChoice)}
                  className="input"
                >
                  <option value="" disabled>
                    Choose a reason
                  </option>
                  {LOST_REASONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label="What happened" htmlFor={`${id}-detail`} optional>
                <textarea id={`${id}-detail`} name="lostDetail" maxLength={1900} rows={3} className="input" />
              </Field>
            </>
          ) : null}
          {to === "won" && askValue ? (
            <Field
              label="Value"
              htmlFor={`${id}-value`}
              error={errors.value}
              optional
              hint="There is no value on this deal yet. Without one it counts as a win worth nothing."
            >
              <input
                id={`${id}-value`}
                name="value"
                inputMode="decimal"
                placeholder="12500"
                aria-invalid={Boolean(errors.value)}
                className="input"
              />
            </Field>
          ) : null}
          <Field label="Day it closed" htmlFor={`${id}-date`} error={errors.closeDate}>
            <input
              id={`${id}-date`}
              name="closeDate"
              type="date"
              defaultValue={today}
              max={today}
              aria-invalid={Boolean(errors.closeDate)}
              className="input"
            />
          </Field>
          <DialogFooter>
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Mark as {to}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
