"use client";

import { useRef, useState } from "react";
import Link from "next/link";

import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import type { EntityOption } from "@/lib/crm/search";
import { formatDateShort } from "@/lib/format";
import type { FormState } from "@/lib/forms";
import {
  optionsOf,
  PROJECT_HEALTH_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  type Option,
} from "@/lib/projects/labels";
import { openWork, type OpenWork } from "@/lib/projects/open-work";
import type { TemplateItem } from "@/lib/projects/queries";
import { lastDay } from "@/lib/projects/template";
import { lookUpDeal } from "@/lib/quotes/links";
import { useActionForm } from "@/lib/use-action-form";

import { SelectField } from "./form-dialog";
import { TemplatePreview } from "./template-preview";

export type ProjectFormValues = {
  name: string;
  company: EntityOption | null;
  deal: EntityOption | null;
  ownerId: string | null;
  projectType: string | null;
  status: string;
  health: string;
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  successCriteria: string | null;
  notes: string | null;
  version?: string;
};

type Template = { id: string; name: string; description: string | null; projectType: string | null };

export function ProjectForm({
  action,
  initial,
  people,
  today,
  templates,
  work,
  submitLabel,
  cancelHref,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: ProjectFormValues;
  people: Option[];
  today: string;
  /** For a new project only. */
  templates?: { list: Template[]; items: TemplateItem[] };
  /** What is not finished, for a project that exists. */
  work?: OpenWork;
  submitLabel: string;
  cancelHref: string;
}) {
  const form = useActionForm(action);
  const errors = form.state?.fieldErrors;

  const [company, setCompany] = useState(initial.company);
  // A picker keeps its own choice, so one that is filled in for you is started afresh.
  const [filled, setFilled] = useState(0);
  const latestDeal = useRef<string | null>(null);
  const [status, setStatus] = useState(initial.status);
  const [projectType, setProjectType] = useState(initial.projectType ?? "");
  const [startDate, setStartDate] = useState(initial.startDate ?? "");
  const [endDate, setEndDate] = useState(initial.endDate ?? "");
  const [templateId, setTemplateId] = useState("");
  // The one the form was opened with, even if the page is refreshed behind it.
  const [version] = useState(initial.version);

  function chooseDeal(next: EntityOption | null) {
    latestDeal.current = next?.id ?? null;
    if (!next || company) return;
    // A help, not a need: if it fails, the company is there to choose.
    void lookUpDeal(next.id)
      .catch(() => null)
      .then((found) => {
        if (!found?.company || latestDeal.current !== next.id) return;
        setCompany(found.company);
        setFilled((n) => n + 1);
      });
  }

  function chooseTemplate(id: string) {
    setTemplateId(id);
    const type = templates?.list.find((t) => t.id === id)?.projectType;
    if (type && !projectType) setProjectType(type);
  }

  const items = templates?.items.filter((item) => item.templateId === templateId) ?? [];
  const templateEnds = lastDay(items, startDate || today);
  const endsEarly = Boolean(templateEnds && endDate && endDate < templateEnds);
  const left = work && status === "completed" && initial.status !== "completed" ? openWork(work) : null;

  return (
    <form {...form.props} className="grid gap-4" noValidate>
      {version ? <input type="hidden" name="version" value={version} /> : null}
      <Section title="Project" className="overflow-visible">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="name" error={errors?.name} className="sm:col-span-2">
            <input
              id="name"
              name="name"
              className="input"
              defaultValue={initial.name}
              autoFocus={!initial.name}
              aria-invalid={Boolean(errors?.name)}
            />
          </Field>
          <Field label="Deal" htmlFor="deal" error={errors?.dealId} optional hint="Its quotes show on the project.">
            <EntityPicker
              kind="deal"
              id="deal"
              name="dealId"
              defaultValue={initial.deal}
              companyFirst={company?.id}
              onChange={chooseDeal}
              invalid={Boolean(errors?.dealId)}
            />
          </Field>
          <Field label="Company" htmlFor="company" error={errors?.organizationId} optional>
            <EntityPicker
              key={filled}
              kind="organization"
              id="company"
              name="organizationId"
              defaultValue={company}
              onChange={setCompany}
              invalid={Boolean(errors?.organizationId)}
            />
          </Field>
          <SelectField
            label="Owner"
            name="ownerId"
            options={people}
            empty="Nobody"
            defaultValue={initial.ownerId}
            error={errors?.ownerId}
          />
          <Field label="Type" htmlFor="projectType" error={errors?.projectType} optional>
            <select
              id="projectType"
              name="projectType"
              className="input"
              value={projectType}
              onChange={(e) => setProjectType(e.target.value)}
            >
              <option value="">Not set</option>
              {optionsOf(PROJECT_TYPE_LABELS).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Section>

      <Section title="Plan">
        <div className="grid gap-4 sm:grid-cols-2">
          {templates ? (
            <SelectField
              label="Template"
              name="templateId"
              className="sm:col-span-2"
              options={templates.list.map((t) => ({ value: t.id, label: t.name }))}
              empty="None, start empty"
              onChange={chooseTemplate}
              error={errors?.templateId}
              hint={
                templates.list.length === 0 ? (
                  <>
                    There are none yet. One gives a project its phases, milestones and tasks: make it in{" "}
                    <Link href="/settings/projects" className="link">
                      Settings, Project templates
                    </Link>
                    .
                  </>
                ) : (
                  (templates.list.find((t) => t.id === templateId)?.description ??
                  "A template gives the project its phases, milestones and tasks.")
                )
              }
            />
          ) : null}
          <Field label="Start" htmlFor="startDate" optional error={errors?.startDate}>
            <input
              id="startDate"
              name="startDate"
              type="date"
              className="input"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-invalid={Boolean(errors?.startDate)}
            />
          </Field>
          <Field label="Target end" htmlFor="endDate" optional error={errors?.endDate}>
            <input
              id="endDate"
              name="endDate"
              type="date"
              className="input"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-invalid={Boolean(errors?.endDate)}
            />
          </Field>
          {templateEnds && endDate !== templateEnds ? (
            <p
              role="status"
              className={
                endsEarly
                  ? "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text sm:col-span-2"
                  : "flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-3 sm:col-span-2"
              }
            >
              {endsEarly
                ? `The template has work due after the target end, up to ${formatDateShort(templateEnds)}.`
                : `The template’s last work is due ${formatDateShort(templateEnds)}.`}
              <button type="button" className="btn btn-sm" onClick={() => setEndDate(templateEnds)}>
                End on that day
              </button>
            </p>
          ) : null}
          <SelectField
            label="Status"
            name="status"
            options={optionsOf(PROJECT_STATUS_LABELS)}
            defaultValue={initial.status}
            onChange={setStatus}
            error={errors?.status}
            hint={left ? <span className="text-warn-text">It still has {left}. They stay open.</span> : undefined}
          />
          <SelectField
            label="Health"
            name="health"
            options={optionsOf(PROJECT_HEALTH_LABELS)}
            defaultValue={initial.health}
            error={errors?.health}
          />
        </div>
        {items.length > 0 ? <TemplatePreview items={items} startDate={startDate || today} /> : null}
      </Section>

      <Section title="Details">
        <div className="grid gap-4">
          <Field label="What it is for" htmlFor="description" error={errors?.description} optional>
            <textarea
              id="description"
              name="description"
              className="input min-h-24"
              defaultValue={initial.description ?? ""}
              aria-invalid={Boolean(errors?.description)}
            />
          </Field>
          <Field label="What success looks like" htmlFor="successCriteria" error={errors?.successCriteria} optional>
            <textarea
              id="successCriteria"
              name="successCriteria"
              className="input min-h-20"
              defaultValue={initial.successCriteria ?? ""}
              aria-invalid={Boolean(errors?.successCriteria)}
            />
          </Field>
          <Field label="Good to know" htmlFor="notes" error={errors?.notes} optional>
            <textarea
              id="notes"
              name="notes"
              className="input min-h-20"
              defaultValue={initial.notes ?? ""}
              aria-invalid={Boolean(errors?.notes)}
            />
          </Field>
        </div>
      </Section>

      <FormError>{errors && Object.keys(errors).length === 1 ? null : form.state?.error}</FormError>
      <div className="flex justify-end gap-2">
        <Link href={cancelHref} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
