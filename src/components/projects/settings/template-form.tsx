"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { saveTemplate } from "@/app/(app)/settings/projects/actions";
import { FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { formVersion } from "@/lib/forms";
import { MAX_TEMPLATE_WORK, workProblems, type WorkDraft } from "@/lib/projects/input";
import type { TemplateItem } from "@/lib/projects/queries";
import { workInOrder } from "@/lib/projects/template";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

import { moved, phaseDrafts, PhaseList, RowButtons, type PhaseDraft } from "./phase-list";
import { TemplateFields } from "./template-fields";

type WorkRow = Omit<WorkDraft, "phaseName"> & {
  key: string;
  /** A phase's key, so that renaming the phase keeps its work. Empty for none. */
  phase: string;
};

const KINDS = [
  { kind: "milestone", title: "Milestones", add: "Add milestone" },
  { kind: "task", title: "Tasks", add: "Add task" },
] as const;

function toDrafts(items: TemplateItem[]): { phases: PhaseDraft[]; work: WorkRow[] } {
  const phases = phaseDrafts(items.filter((item) => item.kind === "phase").map((item) => item.name));
  const work = workInOrder(items).flatMap(({ id, kind, name, description, phaseName, offsetDays }) =>
    kind === "phase"
      ? []
      : {
          key: id,
          kind,
          name,
          description: description ?? "",
          phase: phases.find((phase) => phase.name === phaseName)?.key ?? "",
          offsetDays: offsetDays === null ? "" : String(offsetDays),
        },
  );
  return { phases, work };
}

/** A template: what it is called, its phases, and the work in them. Saved all together. */
export function TemplateForm({
  template,
  items,
}: {
  template: { id: string; name: string; description: string | null; projectType: string | null; updatedAt: Date };
  items: TemplateItem[];
}) {
  const router = useRouter();
  const [{ phases, work }, setDrafts] = useState(() => toDrafts(items));
  // The one that was opened, even if the page is refreshed behind it.
  const [version] = useState(() => formVersion(template.updatedAt));
  const form = useActionForm(saveTemplate.bind(null, template.id), {
    onSuccess: () => {
      toast.success("Template saved");
      router.push("/settings/projects");
    },
  });
  const errors = form.state?.fieldErrors;

  const setWork = (next: WorkRow[]) => setDrafts({ phases, work: next });
  function setPhases(next: PhaseDraft[]) {
    // The work of a phase that is removed stays, with no phase.
    setDrafts({
      phases: next,
      work: work.map((row) => (next.some((phase) => phase.key === row.phase) ? row : { ...row, phase: "" })),
    });
  }

  const names = phases.map((phase) => phase.name.trim());
  const drafts = work.map(({ kind, name, description, phase, offsetDays }) => ({
    kind,
    name,
    description,
    phaseName: names[phases.findIndex((p) => p.key === phase)] ?? "",
    offsetDays,
  }));

  return (
    <form onSubmit={form.onSubmit} className="grid gap-4" noValidate>
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="items" value={JSON.stringify({ phases: names, work: drafts })} />
      <Section title="About this template">
        <TemplateFields template={template} errors={errors} />
      </Section>
      <Section title="Phases" description="A project goes through these in order.">
        <PhaseList phases={phases} onChange={setPhases} />
      </Section>
      {KINDS.map(({ kind, title, add }) => {
        const rows = work.filter((row) => row.kind === kind);
        const others = work.filter((row) => row.kind !== kind);
        const change = (key: string, patch: Partial<WorkRow>) =>
          setWork(work.map((row) => (row.key === key ? { ...row, ...patch } : row)));
        return (
          <Section
            key={kind}
            title={title}
            description="Each is due so many days after the project starts. Leave the days empty for no date."
            flush
          >
            <ul className="border-t border-line-soft">
              {rows.map((row, i) => (
                <WorkEditor
                  key={row.key}
                  row={row}
                  phases={phases}
                  problems={form.state?.error ? workProblems(drafts[work.indexOf(row)], names) : {}}
                  first={i === 0}
                  last={i === rows.length - 1}
                  onChange={(patch) => change(row.key, patch)}
                  onMove={(by) => setWork([...others, ...moved(rows, i, by)])}
                  onRemove={() => setWork(work.filter((r) => r.key !== row.key))}
                />
              ))}
            </ul>
            <div className="px-4 py-3">
              <button
                type="button"
                className="btn"
                disabled={work.length >= MAX_TEMPLATE_WORK}
                onClick={() =>
                  setWork([
                    ...work,
                    // The next one is most often in the phase of the one before.
                    {
                      key: crypto.randomUUID(),
                      kind,
                      name: "",
                      description: "",
                      phase: rows.at(-1)?.phase ?? "",
                      offsetDays: "",
                    },
                  ])
                }
              >
                <Plus size={15} aria-hidden />
                {add}
              </button>
            </div>
          </Section>
        );
      })}
      <FormError>{errors && Object.keys(errors).length === 1 ? null : form.state?.error}</FormError>
      <div className="flex justify-end gap-2">
        <Link href="/settings/projects" className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>Save template</SubmitButton>
      </div>
    </form>
  );
}

function WorkEditor({
  row,
  phases,
  problems,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  row: WorkRow;
  phases: PhaseDraft[];
  problems: ReturnType<typeof workProblems>;
  first: boolean;
  last: boolean;
  onChange: (patch: Partial<WorkRow>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const called = row.name.trim() || `this ${row.kind}`;
  const problem = Object.values(problems)[0];
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_88px] gap-2 border-b border-line-soft px-4 py-3",
        "md:grid-cols-[minmax(0,1fr)_170px_88px_auto]",
      )}
    >
      <input
        aria-label={`Name of the ${row.kind}`}
        placeholder="Name"
        className="input max-md:col-span-2"
        value={row.name}
        autoFocus={row.name === ""}
        aria-invalid={Boolean(problems.name)}
        onChange={(e) => onChange({ name: e.target.value })}
      />
      <select
        aria-label={`Phase of ${called}`}
        className="input"
        value={row.phase}
        onChange={(e) => onChange({ phase: e.target.value })}
      >
        <option value="">No phase</option>
        {phases.map((phase, i) => (
          <option key={phase.key} value={phase.key}>
            {phase.name.trim() || `Phase ${i + 1}`}
          </option>
        ))}
      </select>
      <input
        aria-label={`Days after the start, for ${called}`}
        placeholder="Days"
        inputMode="numeric"
        className="input t-num text-right"
        value={row.offsetDays}
        aria-invalid={Boolean(problems.offsetDays)}
        onChange={(e) => onChange({ offsetDays: e.target.value })}
      />
      <span className="max-md:order-last max-md:col-span-2 max-md:justify-self-end">
        <RowButtons called={called} first={first} last={last} onMove={onMove} onRemove={onRemove} />
      </span>
      <input
        aria-label={`Details of ${called}`}
        placeholder="Details, if any"
        className="input col-span-2 text-[13px] md:col-span-3"
        value={row.description}
        aria-invalid={Boolean(problems.description)}
        onChange={(e) => onChange({ description: e.target.value })}
      />
      {problem ? (
        <p role="alert" className="col-span-full text-[13px] text-crit-text">
          {problem}
        </p>
      ) : null}
    </li>
  );
}
