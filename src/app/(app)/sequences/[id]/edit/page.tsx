import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Page } from "@/components/kit/page";
import { SequenceForm } from "@/components/marketing/sequences/sequence-form";
import { Topbar } from "@/components/nav/topbar";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getSequence } from "@/lib/marketing/sequences";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Rename sequence" };

export default async function RenameSequencePage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const sequence = await getSequence(workspace.id, idParam((await params).id));
  if (!sequence) notFound();
  const { id, name, description, updatedAt } = sequence;
  return (
    <>
      <Topbar
        crumbs={[{ label: "Sequences", href: "/sequences" }, { label: name, href: `/sequences/${id}` }, { label: "Rename" }]}
      />
      <Page width="narrow">
        <SequenceForm sequence={{ id, name, description, version: formVersion(updatedAt) }} />
      </Page>
    </>
  );
}
