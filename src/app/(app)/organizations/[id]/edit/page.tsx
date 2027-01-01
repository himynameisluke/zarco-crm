import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { CompanyForm } from "@/components/organizations/company-form";
import { requireUser } from "@/lib/auth";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { companyTags, getCompany } from "@/lib/crm/organizations-queries";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { updateCompany } from "../../actions";

export const metadata: Metadata = { title: "Edit company" };

export default async function EditCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const [company, owners, fields, tags] = await Promise.all([
    getCompany(workspace.id, id),
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "organization"),
    companyTags(workspace.id),
  ]);
  if (!company) notFound();

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Companies", href: "/organizations" },
          { label: company.name, href: `/organizations/${id}` },
          { label: "Edit" },
        ]}
      />
      <Page width="narrow">
        <CompanyForm
          action={updateCompany.bind(null, id)}
          values={{
            ...company,
            version: formVersion(company.updatedAt),
            parent: company.parentId ? { id: company.parentId, label: company.parentName ?? "" } : null,
          }}
          owners={owners}
          fields={fields}
          tags={tags}
          cancelHref={`/organizations/${id}`}
        />
      </Page>
    </>
  );
}
