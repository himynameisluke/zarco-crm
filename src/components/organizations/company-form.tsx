"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { checkCompany } from "@/app/(app)/organizations/actions";
import { CustomFieldInputs } from "@/components/crm/custom-fields";
import { MoreDetails } from "@/components/crm/more-details";
import { SimilarRecords } from "@/components/crm/similar-records";
import { TagInput } from "@/components/crm/tag-input";
import { useRecordForm } from "@/components/crm/use-record-form";
import { CompanyLookup, type CompanyValues } from "@/components/enrichment/company-lookup";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { fillCompanyForm } from "@/components/organizations/fill-company";
import type { SimilarRecord } from "@/lib/crm/contacts-save";
import { customInputName, type CustomField } from "@/lib/crm/custom-fields-values";
import { blankBoxes } from "@/lib/crm/looked-up";
import type { EntityOption } from "@/lib/crm/search";
import { COMPANY_KINDS, LEAD_SOURCES } from "@/lib/crm/vocabulary";
import type { FormState } from "@/lib/forms";

export type CompanyFormValues = {
  id?: string;
  version?: string;
  name?: string;
  domain?: string | null;
  kind?: string;
  ownerId?: string | null;
  phone?: string | null;
  industry?: string | null;
  website?: string | null;
  parent?: EntityOption | null;
  employeeCount?: number | null;
  annualRevenuePence?: number | null;
  companyNumber?: string | null;
  linkedinUrl?: string | null;
  addressLine?: string | null;
  city?: string | null;
  postcode?: string | null;
  country?: string | null;
  leadSource?: string | null;
  tags?: string[];
  description?: string | null;
  notes?: string | null;
  custom?: unknown;
};

type CompanyFormProps = {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  values: CompanyFormValues;
  owners: Array<{ id: string; name: string }>;
  fields: CustomField[];
  tags: string[];
  cancelHref: string;
};

/** The plain text boxes under "More details", in order. */
const TEXT_FIELDS = [
  { name: "website", label: "Website", inputMode: "url" },
  { name: "linkedinUrl", label: "LinkedIn", inputMode: "url" },
  { name: "companyNumber", label: "Company number", hint: "From Companies House" },
  { name: "addressLine", label: "Address" },
  { name: "city", label: "Town or city" },
  { name: "postcode", label: "Postcode" },
  { name: "country", label: "Country" },
] as const;

/** Creates or edits a company. */
export function CompanyForm({ action, values, owners, fields, tags, cancelHref }: CompanyFormProps) {
  const form = useRecordForm(action);
  const { errors } = form;
  // The one the boxes were filled from. If the page refreshes underneath with
  // a colleague's change, this must not move on without them.
  const [version] = useState(values.version);
  const [blank] = useState(() => blankBoxes(values));
  const [typed, setTyped] = useState({ name: values.name ?? "", domain: values.domain ?? "" });
  const [similar, setSimilar] = useState<SimilarRecord[]>([]);
  const exceptId = values.id;
  const lookup = useRef<HTMLDivElement>(null);

  // Look for the same company a moment after typing stops.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      checkCompany({ ...typed, exceptId }).then(
        (found) => current && setSimilar(found),
        () => undefined, // Only a warning. The server checks again on save.
      );
    }, 350);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed, exceptId]);

  function fill(found: CompanyValues) {
    const element = lookup.current?.closest("form");
    if (element) fillCompanyForm(element, found);
  }

  const moreNames = [
    ...TEXT_FIELDS.map((f) => f.name),
    "parentId", "employeeCount", "annualRevenuePence", "leadSource", "tags", "description", "notes",
    ...fields.map((f) => customInputName(f.key)),
  ];
  // When editing, a page with half its values hidden would look as if they were lost.
  const showMore = Boolean(values.id) || moreNames.some((name) => errors[name]);

  return (
    <form {...form.formProps} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {version ? (
        <>
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="blank" value={blank} />
        </>
      ) : null}
      <FormError>{form.error}</FormError>
      {values.id ? null : (
        <div ref={lookup} className="card p-4 sm:p-5">
          <CompanyLookup onPick={fill} />
        </div>
      )}
      <div className="card">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="Name" htmlFor="name" error={errors.name}>
            <input
              id="name" name="name" className="input" defaultValue={values.name} autoFocus={!values.id} autoComplete="off"
              maxLength={200} aria-invalid={Boolean(errors.name)} onChange={(e) => setTyped({ ...typed, name: e.target.value })}
            />
          </Field>
          <Field
            label="Email domain"
            htmlFor="domain"
            optional
            error={errors.domain}
            hint="What comes after the @. New contacts are matched to companies by it."
          >
            <input
              id="domain" name="domain" inputMode="url" className="input" defaultValue={values.domain ?? ""} autoComplete="off"
              placeholder="acme.co.uk" aria-invalid={Boolean(errors.domain)}
              onChange={(e) => setTyped({ ...typed, domain: e.target.value })}
            />
          </Field>
          <SimilarRecords title="You may have this company already" path="/organizations" records={similar} />
          <Field label="Kind" htmlFor="kind" error={errors.kind}>
            <select id="kind" name="kind" className="input" defaultValue={values.kind ?? "prospect"}>
              {COMPANY_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Owner" htmlFor="ownerId" error={errors.ownerId}>
            <select id="ownerId" name="ownerId" className="input" defaultValue={values.ownerId ?? "none"}>
              <option value="none">Nobody</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Phone" htmlFor="phone" optional error={errors.phone}>
            <input id="phone" name="phone" type="tel" className="input" defaultValue={values.phone ?? ""} autoComplete="off" maxLength={50} />
          </Field>
          <Field label="Industry" htmlFor="industry" optional error={errors.industry}>
            <input id="industry" name="industry" className="input" defaultValue={values.industry ?? ""} autoComplete="off" maxLength={200} />
          </Field>
        </div>
        <MoreDetails open={showMore}>
          <Field label="Part of" htmlFor="parent" optional error={errors.parentId} hint="The company that owns this one, or looks after it">
            <EntityPicker
              kind="organization" id="parent" name="parentId" defaultValue={values.parent}
              invalid={Boolean(errors.parentId)} onChange={() => form.edit("parentId")}
            />
          </Field>
          <Field label="Source" htmlFor="leadSource" error={errors.leadSource} hint="How they found us, or we found them">
            <select id="leadSource" name="leadSource" className="input" defaultValue={values.leadSource ?? ""}>
              <option value="">Not set</option>
              {LEAD_SOURCES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Employees" htmlFor="employeeCount" optional error={errors.employeeCount}>
            <input
              id="employeeCount" name="employeeCount" inputMode="numeric" className="input" defaultValue={values.employeeCount ?? ""}
              autoComplete="off" aria-invalid={Boolean(errors.employeeCount)}
            />
          </Field>
          <Field label="Annual revenue (£)" htmlFor="annualRevenuePence" optional error={errors.annualRevenuePence}>
            <input
              id="annualRevenuePence" name="annualRevenuePence" inputMode="decimal" className="input" autoComplete="off"
              defaultValue={values.annualRevenuePence == null ? "" : values.annualRevenuePence / 100}
              aria-invalid={Boolean(errors.annualRevenuePence)}
            />
          </Field>
          {TEXT_FIELDS.map((f) => (
            <Field key={f.name} label={f.label} htmlFor={f.name} optional error={errors[f.name]} hint={"hint" in f ? f.hint : undefined}>
              <input
                id={f.name} name={f.name} className="input" defaultValue={values[f.name] ?? ""} autoComplete="off"
                inputMode={"inputMode" in f ? f.inputMode : undefined} aria-invalid={Boolean(errors[f.name])}
              />
            </Field>
          ))}
          <Field label="Tags" htmlFor="tags" optional error={errors.tags}>
            <TagInput id="tags" name="tags" defaultValue={values.tags} suggestions={tags} onChange={() => form.edit("tags")} />
          </Field>
          <CustomFieldInputs fields={fields} values={values.custom} errors={errors} />
          <Field label="What they do" htmlFor="description" optional error={errors.description} className="sm:col-span-2">
            <textarea id="description" name="description" className="input" rows={2} defaultValue={values.description ?? ""} />
          </Field>
          <Field label="Notes" htmlFor="notes" optional error={errors.notes} className="sm:col-span-2">
            <textarea id="notes" name="notes" className="input" rows={5} defaultValue={values.notes ?? ""} />
          </Field>
        </MoreDetails>
      </div>
      <div className="flex justify-end gap-2">
        <Link href={cancelHref} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{values.id ? "Save changes" : "Add company"}</SubmitButton>
      </div>
    </form>
  );
}
