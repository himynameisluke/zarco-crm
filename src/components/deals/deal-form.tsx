"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";

import { createDeal, updateDeal } from "@/app/(app)/deals/actions";
import { addCompany, addContact, companyOf, peopleAt } from "@/app/(app)/deals/form-lookups";
import {
  CURRENCIES,
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  DEAL_TYPE_LABELS,
  DEAL_TYPES,
  type DealStage,
  type DealType,
} from "@/app/(app)/deals/schema";
import { CustomFieldInputs } from "@/components/crm/custom-fields";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { customInputName, type CustomField } from "@/lib/crm/custom-fields-values";
import type { EntityOption } from "@/lib/crm/search";
import { LEAD_SOURCES } from "@/lib/crm/vocabulary";
import { businessDateString } from "@/lib/dates/business";
import { isClosed } from "@/lib/deals/transition";
import { STAGE_WEIGHTS } from "@/lib/deals/weights";
import { LOST_REASONS, splitLostReason } from "@/lib/reports/lost-reason";
import { useActionForm } from "@/lib/use-action-form";

import { useUnsavedWarning } from "./use-unsaved-warning";

export type DealFormValues = {
  name: string;
  stage: DealStage;
  type: DealType;
  value: string;
  currency: string;
  closeDate: string;
  expectedCloseDate: string;
  lostReason: string | null;
  company: EntityOption | null;
  contact: EntityOption | null;
  ownerId: string | null;
  leadSource: string;
  nextStep: string;
  nextStepDate: string;
  probability: string;
  description: string;
  tags: string;
  custom?: unknown;
};

type DealFormProps = {
  /** Leave out for a new deal. */
  deal?: { id: string; version: string };
  values: DealFormValues;
  members: { id: string; name: string }[];
  /** The workspace's own fields for deals. */
  fields: CustomField[];
};

const MORE = ["type", "leadSource", "nextStep", "nextStepDate", "probability", "tags", "description"];

export function DealForm({ deal, values, members, fields }: DealFormProps) {
  const id = useId();
  const setUnsaved = useUnsavedWarning();
  const form = useActionForm(deal ? updateDeal.bind(null, deal.id) : createDeal);
  const errors = form.state?.fieldErrors ?? {};
  const element = useRef<HTMLFormElement>(null);
  // A save that was refused leaves everything still to be saved, and the form
  // is long enough for the reason to be off the screen.
  useEffect(() => {
    if (!form.state?.error) return;
    setUnsaved(true);
    element.current?.querySelector("[role=alert], [aria-invalid=true]")?.scrollIntoView({ block: "center" });
  }, [form.state, setUnsaved]);
  const [stage, setStage] = useState(values.stage);
  const lost = splitLostReason(values.lostReason);
  const moreError = [...MORE, ...fields.map((f) => customInputName(f.key))].some((name) => errors[name]);

  // The date box means "expected" on an open deal and "closed" on the others,
  // so it starts again with the right date whenever that changes.
  const date = (() => {
    if (isClosed(stage) === isClosed(values.stage)) return values.closeDate;
    return isClosed(stage) ? businessDateString() : values.expectedCloseDate;
  })();
  const owner = members.some((m) => m.id === values.ownerId);

  return (
    <form
      ref={element}
      noValidate
      onChange={() => setUnsaved(true)}
      onSubmit={(e) => {
        setUnsaved(false);
        form.onSubmit(e);
      }}
      className="card grid gap-5 p-5"
    >
      <FormError>{form.state?.fieldErrors ? null : form.state?.error}</FormError>
      {deal ? <input type="hidden" name="version" value={deal.version} /> : null}
      <input type="hidden" name="previousOwnerId" value={values.ownerId ?? ""} />

      <Field label="Name" htmlFor={`${id}-name`} error={errors.name} hint="What you call it between yourselves.">
        <input
          id={`${id}-name`}
          name="name"
          defaultValue={values.name}
          maxLength={200}
          autoFocus={!deal}
          autoComplete="off"
          aria-invalid={Boolean(errors.name)}
          placeholder="Acme, 50 seats"
          className="input"
        />
      </Field>

      <CompanyAndContact
        company={values.company}
        contact={values.contact}
        isNew={!deal}
        errors={errors}
        onChange={() => setUnsaved(true)}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Value" htmlFor={`${id}-value`} error={errors.value} hint="Leave it empty if you do not know yet.">
          <div className="flex gap-2">
            <input
              id={`${id}-value`}
              name="value"
              inputMode="decimal"
              defaultValue={values.value}
              autoComplete="off"
              placeholder="12500"
              aria-invalid={Boolean(errors.value)}
              className="input"
            />
            <select name="currency" aria-label="Currency" defaultValue={values.currency} className="input w-24">
              {[...new Set([...CURRENCIES, values.currency])].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Owner" htmlFor={`${id}-owner`} error={errors.ownerId}>
          <select
            id={`${id}-owner`}
            name="ownerId"
            defaultValue={owner ? (values.ownerId ?? "") : values.ownerId ? "" : "none"}
            className="input"
          >
            {values.ownerId && !owner ? (
              <option value="" disabled>
                Someone who has left
              </option>
            ) : null}
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            {deal ? <option value="none">Nobody</option> : null}
          </select>
        </Field>
        <Field label="Stage" htmlFor={`${id}-stage`} error={errors.stage}>
          <select
            id={`${id}-stage`}
            name="stage"
            value={stage}
            onChange={(e) => setStage(e.target.value as DealStage)}
            className="input"
          >
            {DEAL_STAGES.map((s) => (
              <option key={s} value={s}>
                {DEAL_STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={isClosed(stage) ? "Day it closed" : "Expected close"}
          htmlFor={`${id}-close`}
          error={errors.closeDate}
          optional={!isClosed(stage)}
        >
          <input
            key={date}
            id={`${id}-close`}
            name="closeDate"
            type="date"
            defaultValue={date}
            max={isClosed(stage) ? businessDateString() : undefined}
            aria-invalid={Boolean(errors.closeDate)}
            className="input"
          />
        </Field>
        {stage === "lost" ? (
          <>
            <Field label="Reason lost" htmlFor={`${id}-reason`} error={errors.lostChoice}>
              <select id={`${id}-reason`} name="lostChoice" defaultValue={lost.choice} className="input">
                <option value="">Not recorded</option>
                {LOST_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <Field label="What happened" htmlFor={`${id}-detail`} error={errors.lostDetail} optional>
              <input
                id={`${id}-detail`}
                name="lostDetail"
                defaultValue={lost.detail}
                maxLength={1900}
                className="input"
              />
            </Field>
          </>
        ) : null}
      </div>

      <details
        // Opens by itself when the mistake is inside it.
        key={moreError ? "error" : "more"}
        open={moreError || Boolean(deal) || undefined}
        className="group rounded-lg border border-line px-4 py-3"
      >
        <summary className="font-semibold text-ink-2">More about it</summary>
        <div className="grid gap-5 pt-4 sm:grid-cols-2">
          <Field label="Next step" htmlFor={`${id}-step`} error={errors.nextStep} optional>
            <input
              id={`${id}-step`}
              name="nextStep"
              defaultValue={values.nextStep}
              maxLength={300}
              autoComplete="off"
              placeholder="Send the proposal"
              className="input"
            />
          </Field>
          <Field label="When" htmlFor={`${id}-step-date`} error={errors.nextStepDate} optional>
            <input
              id={`${id}-step-date`}
              name="nextStepDate"
              type="date"
              defaultValue={values.nextStepDate}
              className="input"
            />
          </Field>
          <Field label="Type" htmlFor={`${id}-type`} error={errors.type}>
            <select id={`${id}-type`} name="type" defaultValue={values.type} className="input">
              {DEAL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {DEAL_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Where it came from" htmlFor={`${id}-source`} error={errors.leadSource}>
            <select id={`${id}-source`} name="leadSource" defaultValue={values.leadSource} className="input">
              <option value="">Not recorded</option>
              {LEAD_SOURCES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Chance of winning, %"
            htmlFor={`${id}-chance`}
            error={errors.probability}
            optional
            hint="Leave it empty to go by the stage."
          >
            <input
              id={`${id}-chance`}
              name="probability"
              inputMode="numeric"
              defaultValue={values.probability}
              placeholder={String(STAGE_WEIGHTS[stage] * 100)}
              aria-invalid={Boolean(errors.probability)}
              className="input"
            />
          </Field>
          <Field label="Tags" htmlFor={`${id}-tags`} error={errors.tags} optional hint="Separate them with commas.">
            <input id={`${id}-tags`} name="tags" defaultValue={values.tags} autoComplete="off" className="input" />
          </Field>
          <CustomFieldInputs fields={fields} values={values.custom} errors={errors} />
          <Field
            label="Description"
            htmlFor={`${id}-about`}
            error={errors.description}
            optional
            className="sm:col-span-2"
          >
            <textarea
              id={`${id}-about`}
              name="description"
              defaultValue={values.description}
              maxLength={10_000}
              rows={4}
              className="input"
            />
          </Field>
        </div>
      </details>

      <div className="flex flex-wrap justify-end gap-2">
        <Link href={deal ? `/deals/${deal.id}` : "/deals"} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{deal ? "Save changes" : "Add deal"}</SubmitButton>
      </div>
    </form>
  );
}

/** Both pickers, kept in step: a contact brings their company, and a mismatch is pointed out. */
function CompanyAndContact({
  company: firstCompany,
  contact: firstContact,
  isNew,
  errors,
  onChange,
}: {
  company: EntityOption | null;
  contact: EntityOption | null;
  isNew: boolean;
  errors: Record<string, string>;
  onChange: () => void;
}) {
  const id = useId();
  // The pickers hold their own choice, so changing one from here needs a new key.
  const [company, setCompany] = useState({ option: firstCompany, key: 0 });
  const [contact, setContact] = useState({ option: firstContact, key: 0 });
  const [employer, setEmployer] = useState<EntityOption | null>(null);
  const [colleagues, setColleagues] = useState<EntityOption[]>([]);
  // A pairing that was already saved was somebody's choice.
  const [kept, setKept] = useState(!isNew);
  const [, startTransition] = useTransition();

  const companyId = company.option?.id;
  useEffect(() => {
    let current = true;
    if (companyId) void peopleAt(companyId).then((found) => current && setColleagues(found), () => undefined);
    return () => {
      current = false;
    };
  }, [companyId]);

  function chooseContact(option: EntityOption | null, remount = false) {
    onChange();
    setContact((c) => ({ option, key: remount ? c.key + 1 : c.key }));
    setKept(false);
    setEmployer(null);
    if (!option) return;
    startTransition(async () => {
      const found = await companyOf(option.id).catch(() => null);
      setEmployer(found);
      if (found) setCompany((c) => (c.option ? c : { option: found, key: c.key + 1 }));
    });
  }

  function chooseCompany(option: EntityOption | null) {
    onChange();
    setCompany((c) => ({ ...c, option }));
    setColleagues([]);
    setKept(false);
    const chosen = contact.option;
    if (!chosen || employer) return;
    startTransition(async () => setEmployer(await companyOf(chosen.id).catch(() => null)));
  }

  const mismatch = Boolean(contact.option && company.option && employer && employer.id !== company.option.id && !kept);

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Company" htmlFor={`${id}-company`} error={errors.organizationId} optional>
        <EntityPicker
          key={company.key}
          id={`${id}-company`}
          kind="organization"
          name="organizationId"
          defaultValue={company.option}
          invalid={Boolean(errors.organizationId)}
          onChange={chooseCompany}
          onCreate={async (name) => {
            const result = await addCompany(name);
            if ("error" in result) throw new Error(result.error);
            return result.option;
          }}
        />
      </Field>
      <Field
        label="Main contact"
        htmlFor={`${id}-contact`}
        error={mismatch ? undefined : errors.primaryContactId}
        optional
      >
        <EntityPicker
          key={contact.key}
          id={`${id}-contact`}
          kind="contact"
          name="primaryContactId"
          defaultValue={contact.option}
          invalid={mismatch || Boolean(errors.primaryContactId)}
          onChange={(option) => chooseContact(option)}
          onCreate={async (name) => {
            const result = await addContact(name, company.option?.id ?? null);
            if ("error" in result) throw new Error(result.error);
            return result.option;
          }}
        />
        {!contact.option && company.option && colleagues.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            At {company.option.label}:
            {colleagues.map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.sublabel}
                onClick={() => chooseContact(c, true)}
                className="rounded-full border border-line px-2.5 py-0.5 text-ink-2 hover:bg-sunken pointer-coarse:py-2"
              >
                {c.label}
              </button>
            ))}
          </div>
        ) : null}
      </Field>
      <input type="hidden" name="contactConfirmed" value={kept ? "yes" : ""} />
      {mismatch ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-warn-bg px-3 py-2 sm:col-span-2">
          <p className="min-w-0 flex-1 text-[13.5px] text-warn-text">
            {contact.option?.label} works at {employer?.label}, not {company.option?.label}.
          </p>
          <button type="button" className="btn btn-sm pointer-coarse:h-10" onClick={() => setKept(true)}>
            Keep them
          </button>
          <button type="button" className="btn btn-sm pointer-coarse:h-10" onClick={() => chooseContact(null, true)}>
            Choose someone else
          </button>
        </div>
      ) : null}
    </div>
  );
}
