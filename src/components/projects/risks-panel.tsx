"use client";

import { useState, useTransition } from "react";
import { Check, Pencil, Plus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { deleteRisk, reopenRisk, resolveRisk, saveRisk } from "@/app/(app)/projects/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { formatDateShort } from "@/lib/format";
import { formVersion } from "@/lib/forms";
import {
  optionsOf,
  PROJECT_RISK_KIND_LABELS,
  PROJECT_RISK_LIKELIHOOD_LABELS,
  PROJECT_RISK_SEVERITY_LABELS,
  type Option,
} from "@/lib/projects/labels";
import type { ProjectDetail } from "@/lib/projects/queries";

import { FormDialog, SelectField } from "./form-dialog";
import { SEVERITY_TONE } from "./tones";

type Risk = ProjectDetail["risks"][number];

const noun = (risk: Risk) => (risk.kind === "blocker" ? "blocker" : "risk");

/** What could go wrong on a project, and what already has. Open ones first, the latest at the top. */
export function RisksPanel({
  projectId,
  risks,
  people,
}: {
  projectId: string;
  risks: Risk[];
  people: Option[];
}) {
  const [editing, setEditing] = useState<Risk | "new" | null>(null);
  const [resolving, setResolving] = useState<Risk | null>(null);
  const [pending, startTransition] = useTransition();
  const inOrder = [...risks.filter((r) => r.status !== "resolved"), ...risks.filter((r) => r.status === "resolved")];

  function reopen(risk: Risk) {
    startTransition(async () => {
      const { error } = await reopenRisk(projectId, risk.id);
      if (error) toast.error(error);
      else toast.success(`${risk.title} reopened`);
    });
  }

  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
      <Plus size={15} aria-hidden />
      Raise one
    </button>
  );

  return (
    <>
      {risks.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={TriangleAlert}
            title="No risks or blockers"
            description="A risk is something that might go wrong. A blocker is stopping the work now."
            action={add}
          />
        </div>
      ) : (
        <Section title="Risks and blockers" action={add} flush>
          <ul className="border-t border-line-soft">
            {inOrder.map((risk) => {
              const resolved = risk.status === "resolved";
              return (
                <li
                  key={risk.id}
                  className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line-soft px-4 py-3 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                      {risk.title}
                      <Pill tone={resolved ? "neutral" : SEVERITY_TONE[risk.severity]}>
                        {PROJECT_RISK_SEVERITY_LABELS[risk.severity]} {noun(risk)}
                      </Pill>
                      {resolved ? (
                        <Pill tone="ok">
                          Resolved{risk.resolvedAt ? ` ${formatDateShort(risk.resolvedAt)}` : ""}
                        </Pill>
                      ) : null}
                    </p>
                    {risk.description ? (
                      <p className="text-[13px] break-words whitespace-pre-wrap text-ink-2">{risk.description}</p>
                    ) : null}
                    {risk.mitigation ? (
                      <p className="text-[13px] break-words whitespace-pre-wrap text-ink-2">
                        <span className="text-ink-3">The plan: </span>
                        {risk.mitigation}
                      </p>
                    ) : null}
                    {risk.resolution ? (
                      <p className="text-[13px] break-words whitespace-pre-wrap text-ink-2">
                        <span className="text-ink-3">How it was resolved: </span>
                        {risk.resolution}
                      </p>
                    ) : null}
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-ink-3">
                      <span>Raised {formatDateShort(risk.createdAt)}</span>
                      <span>{people.find((p) => p.value === risk.ownerId)?.label ?? "Nobody"}</span>
                      {risk.likelihood ? (
                        <span>{PROJECT_RISK_LIKELIHOOD_LABELS[risk.likelihood]} likelihood</span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {resolved ? (
                      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => reopen(risk)}>
                        <RotateCcw size={14} aria-hidden />
                        Reopen
                      </button>
                    ) : (
                      <button type="button" className="btn btn-sm" onClick={() => setResolving(risk)}>
                        <Check size={14} aria-hidden />
                        Resolve
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label={`Edit ${risk.title}`}
                      onClick={() => setEditing(risk)}
                    >
                      <Pencil size={15} aria-hidden />
                    </button>
                    <ConfirmButton
                      action={() => deleteRisk(projectId, risk.id)}
                      title={`Delete this ${noun(risk)}?`}
                      description={`“${risk.title}” is removed for everyone and cannot be brought back. To keep it on record, resolve it.`}
                      confirmLabel={`Delete ${noun(risk)}`}
                      ariaLabel={`Delete ${risk.title}`}
                      className="btn btn-ghost btn-icon"
                    >
                      <Trash2 size={15} aria-hidden />
                    </ConfirmButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {editing ? (
        <RiskDialog
          projectId={projectId}
          risk={editing === "new" ? null : editing}
          people={people}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {resolving ? (
        <FormDialog
          title={`Resolve this ${noun(resolving)}`}
          description={resolving.title}
          action={resolveRisk.bind(null, projectId, resolving.id)}
          submitLabel="Mark as resolved"
          savedMessage={`${resolving.title} resolved`}
          onClose={() => setResolving(null)}
        >
          {(errors) => (
            <Field label="How was it resolved?" htmlFor="resolution" error={errors?.resolution} optional>
              <textarea id="resolution" name="resolution" className="input min-h-24" />
            </Field>
          )}
        </FormDialog>
      ) : null}
    </>
  );
}

function RiskDialog({
  projectId,
  risk,
  people,
  onClose,
}: {
  projectId: string;
  risk: Risk | null;
  people: Option[];
  onClose: () => void;
}) {
  const [kind, setKind] = useState<string>(risk?.kind ?? "risk");
  return (
    <FormDialog
      title={risk ? `Edit ${noun(risk)}` : "Raise a risk or blocker"}
      action={saveRisk.bind(null, projectId, risk?.id ?? null)}
      submitLabel={risk ? "Save" : kind === "blocker" ? "Raise blocker" : "Raise risk"}
      savedMessage={risk ? "Saved" : kind === "blocker" ? "Blocker raised" : "Risk raised"}
      onClose={onClose}
    >
      {(errors) => (
        <>
          {risk ? <input type="hidden" name="version" value={formVersion(risk.updatedAt)} /> : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField
              label="Kind"
              name="kind"
              options={optionsOf(PROJECT_RISK_KIND_LABELS)}
              defaultValue={kind}
              onChange={setKind}
              error={errors?.kind}
            />
            <SelectField
              label="Severity"
              name="severity"
              options={optionsOf(PROJECT_RISK_SEVERITY_LABELS)}
              defaultValue={risk?.severity ?? "medium"}
              error={errors?.severity}
            />
            {kind === "blocker" ? null : (
              <SelectField
                label="Likelihood"
                name="likelihood"
                options={optionsOf(PROJECT_RISK_LIKELIHOOD_LABELS)}
                empty="Not sure"
                defaultValue={risk?.likelihood}
                error={errors?.likelihood}
              />
            )}
          </div>
          <Field label="What is the problem?" htmlFor="title" error={errors?.title}>
            <input
              id="title"
              name="title"
              className="input"
              defaultValue={risk?.title}
              aria-invalid={Boolean(errors?.title)}
            />
          </Field>
          <Field label="Details" htmlFor="description" error={errors?.description} optional>
            <textarea
              id="description"
              name="description"
              className="input min-h-20"
              defaultValue={risk?.description ?? ""}
            />
          </Field>
          <Field label="What is the plan?" htmlFor="mitigation" error={errors?.mitigation} optional>
            <textarea
              id="mitigation"
              name="mitigation"
              className="input min-h-20"
              defaultValue={risk?.mitigation ?? ""}
            />
          </Field>
          <SelectField
            label="Person"
            name="ownerId"
            options={people}
            empty="Nobody"
            defaultValue={risk?.ownerId}
            error={errors?.ownerId}
          />
        </>
      )}
    </FormDialog>
  );
}
