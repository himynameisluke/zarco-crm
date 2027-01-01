import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Page } from "@/components/kit/page";
import { ColleaguesSend } from "@/components/marketing/sequences/colleagues-send";
import { StepForm } from "@/components/marketing/sequences/step-form";
import { Topbar } from "@/components/nav/topbar";
import { db } from "@/lib/db";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getSequence, getSteps, stepFigures } from "@/lib/marketing/sequences";
import { people } from "@/lib/marketing/figures";
import { templateOptions } from "@/lib/marketing/templates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Edit step" };

export default async function EditStepPage({ params }: { params: Promise<{ id: string; stepId: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const { id, stepId } = await params;
  const sequence = await getSequence(workspace.id, idParam(id));
  if (!sequence) notFound();
  const [steps, templates, figures] = await Promise.all([
    getSteps(db, sequence.id),
    templateOptions(workspace.id),
    stepFigures(sequence.id),
  ]);
  const position = steps.findIndex((s) => s.id === idParam(stepId));
  const step = steps[position];
  if (!step) notFound();
  const waiting = figures.waiting.get(position) ?? 0;
  return (
    <>
      <Topbar
        crumbs={[
          { label: "Sequences", href: "/sequences" },
          { label: sequence.name, href: `/sequences/${sequence.id}` },
          { label: `Step ${position + 1}` },
        ]}
      />
      <Page width="narrow">
        {waiting > 0 ? (
          <p className="mb-4 rounded-lg bg-sunken px-4 py-3 text-[13.5px]">
            {people(waiting)} {waiting === 1 ? "is" : "are"} waiting for this step. They get the new wording, on the date they
            have now. Nobody gets it twice.
          </p>
        ) : null}
        {step.kind === "email" ? (
          <ColleaguesSend workspace={workspace} sequenceId={sequence.id} position={position} />
        ) : null}
        <StepForm
          sequenceId={sequence.id}
          position={position}
          followsEmail={steps.slice(0, position).some((s) => s.kind === "email")}
          templates={templates}
          step={{
            id: step.id, kind: step.kind, delayDays: step.delayDays, subject: step.subject, bodyHtml: step.bodyHtml,
            taskTitle: step.taskTitle, version: formVersion(step.updatedAt),
          }}
        />
      </Page>
    </>
  );
}
