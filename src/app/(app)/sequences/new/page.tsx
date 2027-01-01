import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { SequenceForm } from "@/components/marketing/sequences/sequence-form";
import { Topbar } from "@/components/nav/topbar";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "New sequence" };

export default async function NewSequencePage() {
  await requireCurrentWorkspace();
  return (
    <>
      <Topbar crumbs={[{ label: "Sequences", href: "/sequences" }, { label: "New sequence" }]} />
      <Page width="narrow">
        <SequenceForm />
      </Page>
    </>
  );
}
