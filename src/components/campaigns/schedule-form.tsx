"use client";

import { scheduleCampaign } from "@/app/(app)/campaigns/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { useActionForm } from "@/lib/use-action-form";

/** Sets a time to send. Everything is checked now, and again when the time comes. */
export function ScheduleForm({ campaignId, version, min }: { campaignId: string; version: string; min: string }) {
  const form = useActionForm(scheduleCampaign.bind(null, campaignId, version));
  return (
    <form onSubmit={form.onSubmit} className="grid gap-2">
      <Field label="Or send it later" htmlFor="at" hint="UK time. It goes within five minutes of it.">
        <div className="flex gap-2">
          <input id="at" name="at" type="datetime-local" className="input min-w-0" required min={min} />
          <SubmitButton tone="plain" pending={form.pending} pendingLabel="Checking…">
            Schedule
          </SubmitButton>
        </div>
      </Field>
      <FormError>{form.state?.error}</FormError>
    </form>
  );
}
