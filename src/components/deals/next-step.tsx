"use client";

import { useState } from "react";
import { ArrowRight, Check } from "lucide-react";

import { saveNextStep } from "@/app/(app)/deals/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { dueLabel } from "@/lib/dates/business";
import { formatDay } from "@/lib/dates/calendar";
import { useActionForm } from "@/lib/use-action-form";

type NextStepProps = { dealId: string; nextStep: string | null; nextStepDate: string | null; due: boolean };

/** The one thing to do next on a deal. Doing it asks what comes after. */
export function NextStep({ dealId, nextStep, nextStepDate, due }: NextStepProps) {
  const [mode, setMode] = useState<"show" | "edit" | "done">("show");
  const form = useActionForm(saveNextStep.bind(null, dealId), { onSuccess: () => setMode("show") });
  const errors = form.state?.fieldErrors;

  if (mode === "show") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ArrowRight size={17} aria-hidden className="shrink-0 text-link" />
        {nextStep ? (
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-semibold [overflow-wrap:anywhere]">{nextStep}</p>
            {nextStepDate ? (
              <p className={due ? "text-[13px] font-semibold text-high-text" : "text-[13px] text-ink-3"}>
                {formatDay(nextStepDate)}, {dueLabel(nextStepDate)}
              </p>
            ) : (
              <p className="text-[13px] text-ink-3">No date</p>
            )}
          </div>
        ) : (
          <p className="min-w-0 flex-1 text-ink-3">No next step. Deals with one are far less likely to go quiet.</p>
        )}
        <div className="flex gap-2">
          {nextStep ? (
            <button type="button" className="btn" onClick={() => setMode("done")}>
              <Check size={15} aria-hidden />
              Done
            </button>
          ) : null}
          <button type="button" className="btn" onClick={() => setMode("edit")}>
            {nextStep ? "Change" : "Add a next step"}
          </button>
        </div>
      </div>
    );
  }

  const done = mode === "done";
  return (
    <form
      {...form.props}
      onKeyDown={(e) => e.key === "Escape" && setMode("show")}
      noValidate
      className="grid gap-3"
    >
      <FormError>{errors ? null : form.state?.error}</FormError>
      <input type="hidden" name="was" value={nextStep ?? ""} />
      {done ? <input type="hidden" name="done" value="yes" /> : null}
      <div className="grid items-start gap-3 sm:grid-cols-[1fr_170px]">
        <Field
          label={done ? "What comes next?" : "Next step"}
          htmlFor="next-step"
          error={errors?.nextStep}
          hint={done ? `“${nextStep}” goes on the timeline as done.` : undefined}
        >
          <input
            id="next-step"
            name="nextStep"
            defaultValue={done ? "" : (nextStep ?? "")}
            maxLength={300}
            autoFocus
            autoComplete="off"
            placeholder="Send the contract to Priya"
            className="input"
          />
        </Field>
        <Field label="When" htmlFor="next-step-date" optional error={errors?.nextStepDate}>
          <input
            id="next-step-date"
            name="nextStepDate"
            type="date"
            defaultValue={done ? "" : (nextStepDate ?? "")}
            className="input"
          />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={form.pending} onClick={() => setMode("show")}>
          Cancel
        </button>
        <SubmitButton pending={form.pending} tone="plain">
          Save
        </SubmitButton>
      </div>
    </form>
  );
}
