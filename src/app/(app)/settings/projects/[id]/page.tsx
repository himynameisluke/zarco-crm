import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Trash2 } from "lucide-react";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { TemplateForm } from "@/components/projects/settings/template-form";
import { idParam } from "@/lib/ids";
import { getTemplateDetail } from "@/lib/projects/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { deleteTemplate } from "../actions";

export const metadata: Metadata = { title: "Project template" };

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const detail = await getTemplateDetail(workspace.id, id);
  if (!detail) notFound();
  const { template, items } = detail;

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Settings" },
          { label: "Project templates", href: "/settings/projects" },
          { label: template.name },
        ]}
        actions={
          <ConfirmButton
            action={deleteTemplate.bind(null, id)}
            title={`Delete ${template.name}?`}
            description="Projects already made from it keep everything they have. The template itself cannot be brought back."
            confirmLabel="Delete template"
          >
            <Trash2 size={15} aria-hidden />
            Delete
          </ConfirmButton>
        }
      />
      <Page width="narrow">
        <TemplateForm template={template} items={items} />
      </Page>
    </>
  );
}
