"use client";

import { useState, useTransition } from "react";
import { Check, Flag, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { deleteMilestone, saveMilestone, setMilestoneDone } from "@/app/(app)/projects/actions";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { formatDateShort } from "@/lib/format";
import { formVersion } from "@/lib/forms";
import type { Option } from "@/lib/projects/labels";
import type { ProjectDetail } from "@/lib/projects/queries";

import { DueDate } from "./due-date";
import { FormDialog, SelectField } from "./form-dialog";

type Milestone = ProjectDetail["milestones"][number];

/** A project's milestones: those to come by date, then those reached. */
export function MilestonesPanel({
  projectId,
  milestones,
  phases,
  people,
}: {
  projectId: string;
  milestones: Milestone[];
  phases: Option[];
  people: Option[];
}) {
  const [editing, setEditing] = useState<Milestone | "new" | null>(null);
  const [pending, startTransition] = useTransition();
  const inOrder = [...milestones.filter((m) => !m.completedAt), ...milestones.filter((m) => m.completedAt)];
  const nameIn = (options: Option[], id: string | null) => options.find((o) => o.value === id)?.label;

  function setDone(milestone: Milestone, done: boolean) {
    startTransition(async () => {
      const { error } = await setMilestoneDone(projectId, milestone.id, done);
      if (error) toast.error(error);
      else toast.success(done ? `${milestone.name} reached` : `${milestone.name} reopened`);
    });
  }

  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
      <Plus size={15} aria-hidden />
      Add milestone
    </button>
  );

  return (
    <>
      {milestones.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Flag}
            title="No milestones yet"
            description="Add the points that matter, such as sign-off or go-live, and the day each is due."
            action={add}
          />
        </div>
      ) : (
        <Section title="Milestones" action={add} flush>
          <ul className="border-t border-line-soft">
            {inOrder.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line-soft px-4 py-3 last:border-b-0"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                    {m.name}
                    {m.completedAt ? <Pill tone="ok">Reached {formatDateShort(m.completedAt)}</Pill> : null}
                  </p>
                  {m.description ? (
                    <p className="text-[13px] break-words whitespace-pre-wrap text-ink-3">{m.description}</p>
                  ) : null}
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-ink-3">
                    <DueDate date={m.dueDate} finished={Boolean(m.completedAt)} none="No due date" />
                    <span>{nameIn(phases, m.phaseId) ?? "No phase"}</span>
                    <span>{nameIn(people, m.ownerId) ?? "Nobody"}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {m.completedAt ? (
                    <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setDone(m, false)}>
                      <RotateCcw size={14} aria-hidden />
                      Reopen
                    </button>
                  ) : (
                    <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setDone(m, true)}>
                      <Check size={14} aria-hidden />
                      Reached
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Edit ${m.name}`}
                    onClick={() => setEditing(m)}
                  >
                    <Pencil size={15} aria-hidden />
                  </button>
                  <ConfirmButton
                    action={() => deleteMilestone(projectId, m.id)}
                    title="Delete this milestone?"
                    description={`“${m.name}” is removed for everyone and cannot be brought back. Its tasks stay, without a milestone.`}
                    confirmLabel="Delete milestone"
                    ariaLabel={`Delete ${m.name}`}
                    className="btn btn-ghost btn-icon"
                  >
                    <Trash2 size={15} aria-hidden />
                  </ConfirmButton>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {editing ? (
        <MilestoneDialog
          projectId={projectId}
          milestone={editing === "new" ? null : editing}
          phases={phases}
          people={people}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function MilestoneDialog({
  projectId,
  milestone,
  phases,
  people,
  onClose,
}: {
  projectId: string;
  milestone: Milestone | null;
  phases: Option[];
  people: Option[];
  onClose: () => void;
}) {
  return (
    <FormDialog
      title={milestone ? "Edit milestone" : "Add a milestone"}
      action={saveMilestone.bind(null, projectId, milestone?.id ?? null)}
      submitLabel={milestone ? "Save milestone" : "Add milestone"}
      savedMessage={milestone ? "Milestone saved" : "Milestone added"}
      onClose={onClose}
    >
      {(errors) => (
        <>
          {milestone ? <input type="hidden" name="version" value={formVersion(milestone.updatedAt)} /> : null}
          <Field label="Name" htmlFor="name" error={errors?.name}>
            <input
              id="name"
              name="name"
              className="input"
              defaultValue={milestone?.name}
              aria-invalid={Boolean(errors?.name)}
            />
          </Field>
          <Field label="Details" htmlFor="description" error={errors?.description} optional>
            <textarea
              id="description"
              name="description"
              className="input min-h-20"
              defaultValue={milestone?.description ?? ""}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Due" htmlFor="dueDate" error={errors?.dueDate}>
              <input
                id="dueDate"
                name="dueDate"
                type="date"
                className="input"
                defaultValue={milestone?.dueDate ?? ""}
                aria-invalid={Boolean(errors?.dueDate)}
              />
            </Field>
            <SelectField
              label="Phase"
              name="phaseId"
              options={phases}
              empty="No phase"
              defaultValue={milestone?.phaseId}
              error={errors?.phaseId}
            />
            <SelectField
              label="Person"
              name="ownerId"
              options={people}
              empty="Nobody"
              defaultValue={milestone?.ownerId}
              error={errors?.ownerId}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}
