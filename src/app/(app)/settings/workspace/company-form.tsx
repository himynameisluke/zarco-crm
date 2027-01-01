"use client";

import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { useActionForm } from "@/lib/use-action-form";
import type { WorkspaceSettings } from "@/lib/workspace/settings";

import { saveCompanyDetails } from "./actions";

type Props = { name: string; settings: WorkspaceSettings; version: string };

export function CompanyForm({ name, settings, version }: Props) {
  const form = useActionForm(saveCompanyDetails.bind(null, version), {
    onSuccess: () => toast.success("Company details saved"),
  });
  const errors = form.state?.fieldErrors;
  /** What every plain text box here has in common. */
  const input = (field: string, value: string | number) => ({
    id: field,
    name: field,
    defaultValue: value,
    className: "input",
    "aria-invalid": errors?.[field] ? true : undefined,
  });

  return (
    <form onSubmit={form.onSubmit} className="grid gap-4">
      <Section title="Company" description="Who your quotes come from. Marketing email shows it at the foot, as the law asks.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Workspace name" htmlFor="name" error={errors?.name} hint="Shown in the CRM and in invites">
            <input {...input("name", name)} maxLength={80} required />
          </Field>
          <Field label="Legal name" htmlFor="legalName" error={errors?.legalName} hint="As registered, such as Zarco Ltd">
            <input {...input("legalName", settings.legalName)} maxLength={200} autoComplete="organization" />
          </Field>
          <Field label="Company number" htmlFor="companyNumber" error={errors?.companyNumber}>
            <input {...input("companyNumber", settings.companyNumber)} maxLength={20} />
          </Field>
          <Field label="VAT number" htmlFor="vatNumber" error={errors?.vatNumber} optional>
            <input {...input("vatNumber", settings.vatNumber)} maxLength={20} />
          </Field>
          <Field label="Registered address" htmlFor="registeredAddress" error={errors?.registeredAddress} className="sm:col-span-2">
            <textarea {...input("registeredAddress", settings.registeredAddress)} rows={3} maxLength={500} />
          </Field>
          <Field label="Website" htmlFor="website" error={errors?.website} optional className="sm:col-span-2">
            <input {...input("website", settings.website)} inputMode="url" autoComplete="url" />
          </Field>
        </div>
      </Section>

      <Section title="Quotes" description="What a new quote starts with. Quotes you have already made do not change.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Valid for (days)" htmlFor="quoteValidDays" error={errors?.quoteValidDays}>
            <input {...input("quoteValidDays", settings.quoteValidDays)} inputMode="numeric" required />
          </Field>
          <Field label="VAT (%)" htmlFor="defaultTaxPercent" error={errors?.defaultTaxPercent}>
            <input {...input("defaultTaxPercent", settings.defaultTaxPercent)} inputMode="decimal" required />
          </Field>
          <Field label="Terms" htmlFor="quoteTerms" error={errors?.quoteTerms} optional className="sm:col-span-2">
            <textarea {...input("quoteTerms", settings.quoteTerms)} rows={5} maxLength={5000} />
          </Field>
        </div>
      </Section>

      <Section title="Reminders">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="A deal is going cold after (days)"
            htmlFor="staleDealDays"
            error={errors?.staleDealDays}
            hint="With nothing logged against it"
          >
            <input {...input("staleDealDays", settings.staleDealDays)} inputMode="numeric" required />
          </Field>
          <Field
            label="Show a renewal (days ahead)"
            htmlFor="renewalNoticeDays"
            error={errors?.renewalNoticeDays}
            hint="Before the contract ends"
          >
            <input {...input("renewalNoticeDays", settings.renewalNoticeDays)} inputMode="numeric" required />
          </Field>
        </div>
      </Section>

      <FormError>{form.state?.error}</FormError>
      <div className="flex justify-end">
        <SubmitButton pending={form.pending}>Save company details</SubmitButton>
      </div>
    </form>
  );
}
