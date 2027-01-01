"use client";

import { useState } from "react";
import Link from "next/link";

import {
  BILLING_PERIOD_LABELS,
  CONTRACT_BILLING_PERIODS,
  CONTRACT_STATUS,
  CONTRACT_STATUSES,
  yearlyPence,
  type ContractBillingPeriod,
  type ContractStatus,
} from "@/app/(app)/renewals/schema";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import type { FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/format";
import { useActionForm } from "@/lib/use-action-form";

type Option = { id: string; label: string };

type ContractFormProps = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  defaults: {
    name?: string;
    organization?: Option | null;
    deal?: Option | null;
    ownerId?: string | null;
    /** Left out for a new contract, which is always active. */
    status?: ContractStatus;
    valuePence?: number | null;
    currency?: string;
    billingPeriod: ContractBillingPeriod;
    startDate: string;
    endDate: string;
    autoRenew?: boolean;
    notes?: string | null;
  };
  members: { id: string; name: string }[];
  submitLabel: string;
  cancelHref: string;
};

/** "£1,234.50" as pence, or null while it is not an amount yet. */
function asPence(text: string): number | null {
  const clean = text.replace(/[£,\s]/g, "");
  return /^\d{1,10}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

export function ContractForm({ action, defaults, members, submitLabel, cancelHref }: ContractFormProps) {
  const { state, pending, props } = useActionForm(action);
  const errors = state?.fieldErrors ?? {};
  const [value, setValue] = useState(defaults.valuePence == null ? "" : (defaults.valuePence / 100).toFixed(2));
  const [period, setPeriod] = useState(defaults.billingPeriod);
  const currency = defaults.currency ?? "GBP";
  const pence = asPence(value);
  const symbol = currency === "GBP" ? "£" : currency;

  return (
    <form {...props} className="grid gap-4">
      {/* Visible, or the company and deal pickers are cut off at the edge of the card. */}
      <Section title="What it is" className="overflow-visible">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="name" error={errors.name} className="sm:col-span-2">
            <input
              id="name"
              name="name"
              className="input"
              defaultValue={defaults.name}
              placeholder="Acme support retainer"
              aria-invalid={Boolean(errors.name)}
            />
          </Field>
          <Field label="Company" htmlFor="organizationId" error={errors.organizationId} optional>
            <EntityPicker id="organizationId" name="organizationId" kind="organization" defaultValue={defaults.organization} />
          </Field>
          <Field label="Deal it came from" htmlFor="dealId" error={errors.dealId} optional>
            <EntityPicker id="dealId" name="dealId" kind="deal" defaultValue={defaults.deal} />
          </Field>
          <Field label="Owner" htmlFor="ownerId" error={errors.ownerId} hint="Is told when it is about to end.">
            <select id="ownerId" name="ownerId" className="input" defaultValue={defaults.ownerId ?? ""}>
              <option value="">Nobody: tell everyone</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          {defaults.status ? (
            <Field label="Status" htmlFor="status" error={errors.status}>
              <select id="status" name="status" className="input" defaultValue={defaults.status}>
                {CONTRACT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {CONTRACT_STATUS[s].label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
      </Section>

      <Section title="Price">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Billed" htmlFor="billingPeriod" error={errors.billingPeriod}>
            <select
              id="billingPeriod"
              name="billingPeriod"
              className="input"
              value={period}
              onChange={(e) => setPeriod(e.target.value as ContractBillingPeriod)}
            >
              {CONTRACT_BILLING_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {BILLING_PERIOD_LABELS[p]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={period === "one_off" ? `Amount (${symbol})` : `Amount each time (${symbol})`}
            htmlFor="valuePence"
            optional
            error={errors.valuePence}
            hint={
              period === "one_off"
                ? "One-off work is not counted as recurring revenue."
                : pence
                  ? `${formatMoney(yearlyPence(pence, period), currency)} over a year`
                  : undefined
            }
          >
            <input
              id="valuePence"
              name="valuePence"
              className="input t-num"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={Boolean(errors.valuePence)}
            />
          </Field>
        </div>
      </Section>

      <Section title="Dates">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts on" htmlFor="startDate" error={errors.startDate}>
            <input
              id="startDate"
              name="startDate"
              type="date"
              className="input"
              defaultValue={defaults.startDate}
              aria-invalid={Boolean(errors.startDate)}
            />
          </Field>
          <Field label="Ends on" htmlFor="endDate" error={errors.endDate}>
            <input
              id="endDate"
              name="endDate"
              type="date"
              className="input"
              defaultValue={defaults.endDate}
              aria-invalid={Boolean(errors.endDate)}
            />
          </Field>
          {period === "one_off" ? null : (
            <Field label="When it ends" htmlFor="autoRenew" error={errors.autoRenew} className="sm:col-span-2">
              <select id="autoRenew" name="autoRenew" className="input" defaultValue={defaults.autoRenew ? "yes" : "no"}>
                <option value="no">Somebody has to renew it</option>
                <option value="yes">It renews by itself for the same length of time</option>
              </select>
            </Field>
          )}
          <Field label="Notes" htmlFor="notes" error={errors.notes} optional className="sm:col-span-2">
            <textarea id="notes" name="notes" className="input" rows={3} defaultValue={defaults.notes ?? ""} />
          </Field>
        </div>
      </Section>

      <FormError>{state?.error}</FormError>
      <div className="flex justify-end gap-2">
        <Link href={cancelHref} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
