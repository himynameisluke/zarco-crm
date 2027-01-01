import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { TemplateForm } from "@/components/campaigns/template-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getTemplate } from "@/lib/marketing/templates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Edit template" };

export default async function EditTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const template = await getTemplate(workspace.id, idParam((await params).id));
  if (!template) notFound();
  return (
    <>
      <Topbar
        crumbs={[
          { label: "Campaigns", href: "/campaigns" },
          { label: "Templates", href: "/campaigns/templates" },
          { label: template.name },
        ]}
      />
      <Page width="narrow">
        <TemplateForm
          template={{
            id: template.id,
            name: template.name,
            subject: template.subject,
            bodyHtml: template.bodyHtml,
            version: formVersion(template.updatedAt),
          }}
        />
      </Page>
    </>
  );
}
