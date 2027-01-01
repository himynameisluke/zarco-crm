"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { checkContact, createCompanyFromPicker } from "@/app/(app)/contacts/actions";
import { CustomFieldInputs } from "@/components/crm/custom-fields";
import { MoreDetails } from "@/components/crm/more-details";
import { SimilarRecords } from "@/components/crm/similar-records";
import { TagInput } from "@/components/crm/tag-input";
import { useRecordForm } from "@/components/crm/use-record-form";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import type { SimilarRecord } from "@/lib/crm/contacts-save";
import { customInputName, type CustomField } from "@/lib/crm/custom-fields-values";
import type { EntityOption } from "@/lib/crm/search";
import { LEAD_SOURCES, LIFECYCLE_STAGES } from "@/lib/crm/vocabulary";
import type { FormState } from "@/lib/forms";

export type ContactFormValues = {
  id?: string;
  version?: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  company?: EntityOption | null;
  lifecycleStage?: string;
  ownerId?: string | null;
  leadSource?: string | null;
  linkedinUrl?: string | null;
  location?: string | null;
  tags?: string[];
  notes?: string | null;
  custom?: unknown;
};

type ContactFormProps = {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  values: ContactFormValues;
  owners: Array<{ id: string; name: string }>;
  fields: CustomField[];
  tags: string[];
  cancelHref: string;
};

const MORE = ["leadSource", "linkedinUrl", "location", "tags", "notes"] as const;

/** Creates or edits a contact. */
export function ContactForm({ action, values, owners, fields, tags, cancelHref }: ContactFormProps) {
  const form = useRecordForm(action);
  const { errors } = form;
  // The one the boxes were filled from. If the page refreshes underneath with
  // a colleague's change, this must not move on without them.
  const [version] = useState(values.version);
  const [typed, setTyped] = useState({
    firstName: values.firstName ?? "",
    lastName: values.lastName ?? "",
    email: values.email ?? "",
  });
  const [company, setCompany] = useState<EntityOption | null>(values.company ?? null);
  const [found, setFound] = useState<{ similar: SimilarRecord[]; company: EntityOption | null }>({ similar: [], company: null });
  const exceptId = values.id;

  // Look for the same person a moment after typing stops.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      checkContact({ ...typed, exceptId }).then(
        (result) => current && setFound(result),
        () => undefined, // Only a warning. The server checks again on save.
      );
    }, 350);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed, exceptId]);

  const onType = (name: keyof typeof typed) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setTyped((before) => ({ ...before, [name]: e.target.value }));
  const suggestion = !company && found.company ? found.company : null;
  const moreNames = [...MORE, ...fields.map((f) => customInputName(f.key))];
  const showMore =
    Boolean(values.leadSource || values.linkedinUrl || values.location || values.tags?.length || values.notes) ||
    moreNames.some((name) => errors[name]);

  return (
    <form {...form.formProps} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {version ? <input type="hidden" name="version" value={version} /> : null}
      <FormError>{form.error}</FormError>
      <div className="card">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="First name" htmlFor="firstName" error={errors.firstName}>
            <input
              id="firstName" name="firstName" className="input" defaultValue={values.firstName ?? ""} onChange={onType("firstName")}
              autoFocus={!values.id} autoComplete="off" maxLength={200} aria-invalid={Boolean(errors.firstName)}
            />
          </Field>
          <Field label="Last name" htmlFor="lastName" optional error={errors.lastName}>
            <input
              id="lastName" name="lastName" className="input" defaultValue={values.lastName ?? ""} onChange={onType("lastName")}
              autoComplete="off" maxLength={200} aria-invalid={Boolean(errors.lastName)}
            />
          </Field>
          <Field label="Email" htmlFor="email" optional error={errors.email}>
            <input
              id="email" name="email" type="email" inputMode="email" className="input" defaultValue={values.email ?? ""}
              onChange={onType("email")} autoComplete="off" aria-invalid={Boolean(errors.email)}
            />
          </Field>
          <Field label="Phone" htmlFor="phone" optional error={errors.phone}>
            <input
              id="phone" name="phone" type="tel" className="input" defaultValue={values.phone ?? ""} autoComplete="off"
              maxLength={50} aria-invalid={Boolean(errors.phone)}
            />
          </Field>
          <SimilarRecords title="You may have this person already" path="/contacts" records={found.similar} />
          <Field label="Job title" htmlFor="title" optional error={errors.title}>
            <input id="title" name="title" className="input" defaultValue={values.title ?? ""} autoComplete="off" maxLength={200} />
          </Field>
          <Field
            label="Company"
            htmlFor="company"
            optional
            error={errors.organizationId}
            hint={
              suggestion ? (
                <>
                  That address is {suggestion.label}&rsquo;s.{" "}
                  <button
                    type="button"
                    className="link font-medium pointer-coarse:min-h-[40px]"
                    onClick={() => {
                      setCompany(suggestion);
                      form.edit("organizationId");
                    }}
                  >
                    Use {suggestion.label}
                  </button>
                </>
              ) : undefined
            }
          >
            <EntityPicker
              // A new key, because the picker reads its value once.
              key={company?.id ?? "none"}
              kind="organization"
              id="company"
              name="organizationId"
              defaultValue={company}
              invalid={Boolean(errors.organizationId)}
              onChange={(option) => {
                setCompany(option);
                form.edit("organizationId");
              }}
              onCreate={(name) => createCompanyFromPicker(name, typed.email)}
            />
          </Field>
          <Field label="Stage" htmlFor="lifecycleStage" error={errors.lifecycleStage}>
            <select id="lifecycleStage" name="lifecycleStage" className="input" defaultValue={values.lifecycleStage ?? "lead"}>
              {LIFECYCLE_STAGES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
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
        </div>
        <MoreDetails open={showMore}>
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
          <Field label="LinkedIn" htmlFor="linkedinUrl" optional error={errors.linkedinUrl}>
            <input
              id="linkedinUrl" name="linkedinUrl" inputMode="url" className="input" defaultValue={values.linkedinUrl ?? ""}
              placeholder="linkedin.com/in/…" autoComplete="off" aria-invalid={Boolean(errors.linkedinUrl)}
            />
          </Field>
          <Field label="Location" htmlFor="location" optional error={errors.location}>
            <input id="location" name="location" className="input" defaultValue={values.location ?? ""} autoComplete="off" maxLength={200} />
          </Field>
          <Field label="Tags" htmlFor="tags" optional error={errors.tags}>
            <TagInput id="tags" name="tags" defaultValue={values.tags} suggestions={tags} onChange={() => form.edit("tags")} />
          </Field>
          <CustomFieldInputs fields={fields} values={values.custom} errors={errors} />
          <Field label="Notes" htmlFor="notes" optional error={errors.notes} className="sm:col-span-2">
            <textarea id="notes" name="notes" className="input" rows={5} defaultValue={values.notes ?? ""} />
          </Field>
        </MoreDetails>
      </div>
      <div className="flex justify-end gap-2">
        <Link href={cancelHref} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{values.id ? "Save changes" : "Add contact"}</SubmitButton>
      </div>
    </form>
  );
}
