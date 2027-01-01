import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Page } from "@/components/kit/page";
import { ColleaguesSend } from "@/components/marketing/sequences/colleagues-send";
import { StepForm } from "@/components/marketing/sequences/step-form";
import { Topbar } from "@/components/nav/topbar";
import { db } from "@/lib/db";
import { idParam, oneParam } from "@/lib/ids";
import { getSequence, getSteps } from "@/lib/marketing/sequences";
import { templateOptions } from "@/lib/marketing/templates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Add a step" };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** `?at=` is where it goes, counting from 0. Left out, it goes last. */
export default async function NewStepPage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const sequence = await getSequence(workspace.id, idParam((await params).id));
  if (!sequence) notFound();
  const [steps, templates] = await Promise.all([getSteps(db, sequence.id), templateOptions(workspace.id)]);
  const asked = Number.parseInt(oneParam((await searchParams).at) ?? "", 10);
  const position = asked >= 0 && asked < steps.length ? asked : steps.length;
  return (
    <>
      <Topbar
        crumbs={[
          { label: "Sequences", href: "/sequences" },
          { label: sequence.name, href: `/sequences/${sequence.id}` },
          { label: "Add a step" },
        ]}
      />
      <Page width="narrow">
        <ColleaguesSend workspace={workspace} sequenceId={sequence.id} position={position} />
        <StepForm
          sequenceId={sequence.id}
          position={position}
          followsEmail={steps.slice(0, position).some((s) => s.kind === "email")}
          templates={templates}
        />
      </Page>
    </>
  );
}
