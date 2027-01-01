import type { Metadata } from "next";

import { TemplateForm } from "@/components/campaigns/template-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "New template" };

export default async function NewTemplatePage() {
  await requireCurrentWorkspace();
  return (
    <>
      <Topbar
        crumbs={[
          { label: "Campaigns", href: "/campaigns" },
          { label: "Templates", href: "/campaigns/templates" },
          { label: "New template" },
        ]}
      />
      <Page width="narrow">
        <TemplateForm />
      </Page>
    </>
  );
}
