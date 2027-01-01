"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import type { EntityOption } from "@/lib/crm/search";
import { formatMoneyExact } from "@/lib/format";
import type { FormState } from "@/lib/forms";
import { readPercent } from "@/lib/numbers";
import { createFromPicker, lookUpContactCompany, lookUpDeal } from "@/lib/quotes/links";
import type { LineDraft } from "@/lib/quotes/input";
import { taxPence, vatLabel } from "@/lib/quotes/totals";
import { useActionForm } from "@/lib/use-action-form";

import { draftTotalPence, firstLines, QuoteLines, type EditorLine } from "./quote-lines";

/** A record the quote is linked to, and the company that record belongs to. */
type Linked = EntityOption & { companyId?: string | null };

export type QuoteFormValues = {
  company: EntityOption | null;
  deal: Linked | null;
  contact: Linked | null;
  currency: string;
  /** "20", or null for no VAT. */
  vatPercent: string | null;
  validUntil: string | null;
  notes: string | null;
  terms: string | null;
  lines: LineDraft[];
  version?: string;
};

export function QuoteForm({
  action,
  initial,
  defaultVatPercent,
  submitLabel,
  cancelHref,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: QuoteFormValues;
  defaultVatPercent: string;
  submitLabel: string;
  cancelHref: string;
}) {
  const form = useActionForm(action);
  const errors = form.state?.fieldErrors;
  const root = useRef<HTMLFormElement>(null);

  const [company, setCompany] = useState(initial.company);
  const [deal, setDeal] = useState(initial.deal);
  const [contact, setContact] = useState(initial.contact);
  const [currency, setCurrency] = useState(initial.currency);
  // A picker keeps its own choice, so one that is filled in for you is started afresh.
  const [filled, setFilled] = useState({ company: 0, deal: 0, contact: 0 });
  const fill = (which: keyof typeof filled) => setFilled((n) => ({ ...n, [which]: n[which] + 1 }));
  const [lookupError, setLookupError] = useState<string>();
  // Only the answer about the record chosen last may fill in the form.
  const latestLookup = useRef(0);

  const [lines, setLines] = useState<EditorLine[]>(() => firstLines(initial.lines));
  const [chargeVat, setChargeVat] = useState(initial.vatPercent !== null);
  const [vatPercent, setVatPercent] = useState(initial.vatPercent ?? defaultVatPercent);
  // The one the form was opened with, even if the page is refreshed behind it.
  const [version] = useState(initial.version);

  // After a failed save, go to the first thing to put right.
  useEffect(() => {
    if (form.state?.error) {
      root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] button')?.focus();
    }
  }, [form.state]);

  const fillCompany = (next: EntityOption) => {
    setCompany(next);
    fill("company");
  };
  const fillDeal = (next: Linked | null) => {
    setDeal(next);
    fill("deal");
  };
  const fillContact = (next: Linked | null) => {
    setContact(next);
    fill("contact");
  };

  function chooseCompany(next: EntityOption | null) {
    setCompany(next);
    // A deal or a person at another company cannot stay.
    if (deal?.companyId && deal.companyId !== next?.id) fillDeal(null);
    if (contact?.companyId && contact.companyId !== next?.id) fillContact(null);
  }

  /** Asks the server about a choice, and uses the answer unless another choice has been made since. */
  async function lookUp<T>(ask: Promise<T | null>, fillIn: (found: T) => void) {
    const mine = ++latestLookup.current;
    setLookupError(undefined);
    const found = await ask.catch(() => undefined);
    if (mine !== latestLookup.current) return;
    if (found) fillIn(found);
    else if (found === undefined) setLookupError("Could not fill in the rest. Choose it yourself.");
  }

  function chooseDeal(next: EntityOption | null) {
    setDeal(next);
    if (!next) return;
    void lookUp(lookUpDeal(next.id), (found) => {
      setDeal({ ...next, companyId: found.company?.id });
      setCurrency(found.currency);
      if (found.company) fillCompany(found.company);
      if (found.contact) fillContact(found.contact);
      else if (found.company && contact?.companyId && contact.companyId !== found.company.id) fillContact(null);
    });
  }

  function chooseContact(next: EntityOption | null) {
    setContact(next);
    if (!next) return;
    void lookUp(lookUpContactCompany(next.id), (found) => {
      setContact({ ...next, companyId: found.id });
      if (!company) fillCompany(found);
    });
  }

  const creator =
    (kind: "organization" | "contact" | "deal", companyId: string | null) => async (name: string) => {
      const made = await createFromPicker(kind, name, companyId);
      if ("error" in made) throw new Error(made.error);
      return made.option;
    };

  const subtotal = lines.reduce((sum, line) => sum + (draftTotalPence(line) ?? 0), 0);
  const rate = chargeVat ? (readPercent(vatPercent) ?? 0) / 100 : 0;
  const tax = taxPence(subtotal, rate);

  return (
    <form ref={root} onSubmit={form.onSubmit} className="grid gap-4" noValidate>
      <input type="hidden" name="currency" value={currency} />
      <input
        type="hidden"
        name="lines"
        value={JSON.stringify(
          lines.map(({ description, quantity, unitPrice }) => ({ description, quantity, unitPrice })),
        )}
      />
      {version ? <input type="hidden" name="version" value={version} /> : null}

      {/* Not clipped, so the lists of matches can hang over the edge. */}
      <Section
        title="Who it is for"
        description="Choose the deal and the rest fills itself in."
        className="overflow-visible"
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Deal" htmlFor="quote-deal" error={errors?.dealId}>
            <div data-invalid={Boolean(errors?.dealId)}>
              <EntityPicker
                key={filled.deal}
                kind="deal"
                id="quote-deal"
                name="dealId"
                defaultValue={deal}
                onChange={chooseDeal}
                onCreate={creator("deal", company?.id ?? null)}
                companyFirst={company?.id}
                invalid={Boolean(errors?.dealId)}
                disabled={form.pending}
              />
            </div>
          </Field>
          <Field label="Company" htmlFor="quote-company" error={errors?.organizationId}>
            <div data-invalid={Boolean(errors?.organizationId)}>
              <EntityPicker
                key={filled.company}
                kind="organization"
                id="quote-company"
                name="organizationId"
                defaultValue={company}
                onChange={chooseCompany}
                onCreate={creator("organization", null)}
                invalid={Boolean(errors?.organizationId)}
                disabled={form.pending}
              />
            </div>
          </Field>
          <Field label="Contact" htmlFor="quote-contact" error={errors?.contactId} optional>
            <div data-invalid={Boolean(errors?.contactId)}>
              <EntityPicker
                key={filled.contact}
                kind="contact"
                id="quote-contact"
                name="contactId"
                defaultValue={contact}
                onChange={chooseContact}
                onCreate={creator("contact", company?.id ?? null)}
                companyFirst={company?.id}
                invalid={Boolean(errors?.contactId)}
                disabled={form.pending}
              />
            </div>
          </Field>
        </div>
        {lookupError ? (
          <p role="alert" className="mt-3 text-[12.5px] text-crit-text">
            {lookupError}
          </p>
        ) : null}
      </Section>

      <Section title="What it costs">
        <QuoteLines
          lines={lines}
          onChange={setLines}
          currency={currency}
          showErrors={Boolean(form.state?.error)}
          disabled={form.pending}
        />
        {errors?.lines ? (
          <p role="alert" className="mt-2 text-[12.5px] text-crit-text">
            {errors.lines}
          </p>
        ) : null}

        <div className="mt-4 flex flex-col gap-5 border-t border-line pt-4 sm:flex-row sm:items-start sm:justify-between">
          <fieldset className="grid gap-2" disabled={form.pending}>
            <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">VAT</legend>
            <div className="flex items-center gap-2">
              <label className="flex min-h-(--ctrl-h) items-center gap-2">
                <input
                  type="radio"
                  name="vat"
                  value="charge"
                  checked={chargeVat}
                  onChange={() => setChargeVat(true)}
                  className="size-4 accent-link"
                />
                Charge VAT at
              </label>
              <input
                name="vatPercent"
                className="input w-18 text-right"
                inputMode="decimal"
                autoComplete="off"
                aria-label="VAT rate, per cent"
                aria-invalid={Boolean(errors?.vatPercent)}
                value={vatPercent}
                onFocus={() => setChargeVat(true)}
                onChange={(e) => setVatPercent(e.target.value)}
              />
              <span>%</span>
            </div>
            <label className="flex min-h-(--ctrl-h) items-center gap-2">
              <input
                type="radio"
                name="vat"
                value="none"
                checked={!chargeVat}
                onChange={() => setChargeVat(false)}
                className="size-4 accent-link"
              />
              No VAT
            </label>
            {errors?.vatPercent ? (
              <p role="alert" className="text-[12.5px] text-crit-text">
                {errors.vatPercent}
              </p>
            ) : null}
          </fieldset>

          <dl
            aria-live="polite"
            className="t-num grid grid-cols-[auto_auto] items-baseline justify-between gap-x-10 gap-y-1.5 sm:justify-end [&_dd]:text-right"
          >
            <dt className="text-ink-3">Subtotal</dt>
            <dd>{formatMoneyExact(subtotal, currency)}</dd>
            <dt className="text-ink-3">{vatLabel(rate)}</dt>
            <dd>{formatMoneyExact(tax, currency)}</dd>
            <dt className="text-[15px] font-semibold">Total</dt>
            <dd className="text-[19px] font-semibold">{formatMoneyExact(subtotal + tax, currency)}</dd>
          </dl>
        </div>
      </Section>

      <Section title="The small print">
        <div className="grid gap-4">
          <Field
            label="Valid until"
            htmlFor="quote-valid"
            error={errors?.validUntil}
            hint="The client can accept it up to the end of this day. Leave it empty for no limit."
          >
            <input
              id="quote-valid"
              name="validUntil"
              type="date"
              className="input sm:w-48"
              defaultValue={initial.validUntil ?? ""}
              aria-invalid={Boolean(errors?.validUntil)}
              disabled={form.pending}
            />
          </Field>
          <Field label="Notes to the client" htmlFor="quote-notes" error={errors?.notes} optional>
            <textarea
              id="quote-notes"
              name="notes"
              className="input"
              defaultValue={initial.notes ?? ""}
              aria-invalid={Boolean(errors?.notes)}
              disabled={form.pending}
            />
          </Field>
          <Field
            label="Terms"
            htmlFor="quote-terms"
            error={errors?.terms}
            optional
            hint="The client has to agree to these to accept. New quotes start with the terms in Settings, Company details."
          >
            <textarea
              id="quote-terms"
              name="terms"
              className="input min-h-32"
              defaultValue={initial.terms ?? ""}
              aria-invalid={Boolean(errors?.terms)}
              disabled={form.pending}
            />
          </Field>
        </div>
      </Section>

      <FormError>{form.state?.error}</FormError>
      <div className="flex justify-end gap-2">
        <Link href={cancelHref} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
