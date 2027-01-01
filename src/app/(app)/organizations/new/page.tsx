import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { CompanyForm } from "@/components/organizations/company-form";
import { requireUser } from "@/lib/auth";
import { getCompanyName } from "@/lib/crm/contacts-queries";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { companyTags } from "@/lib/crm/organizations-queries";
import type { SearchParams } from "@/lib/crm/views";
import { isUuid, oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { createCompany } from "../actions";

export const metadata: Metadata = { title: "New company" };

/** `name`, `domain` and `parentId` in the address fill in the form, for links from other pages. */
export default async function NewCompanyPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const param = (key: string) => oneParam(params[key])?.replaceAll("\0", "").trim().slice(0, 200) ?? "";
  const parentId = param("parentId");

  const [parentName, owners, fields, tags] = await Promise.all([
    isUuid(parentId) ? getCompanyName(workspace.id, parentId) : null,
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "organization"),
    companyTags(workspace.id),
  ]);

  return (
    <>
      <Topbar crumbs={[{ label: "Companies", href: "/organizations" }, { label: "New company" }]} />
      <Page width="narrow">
        <CompanyForm
          action={createCompany}
          values={{
            name: param("name"),
            domain: param("domain"),
            parent: parentName ? { id: parentId, label: parentName } : null,
            ownerId: user.id,
          }}
          owners={owners}
          fields={fields}
          tags={tags}
          cancelHref={parentName ? `/organizations/${parentId}` : "/organizations"}
        />
      </Page>
    </>
  );
}
