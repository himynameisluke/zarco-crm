import type { Metadata } from "next";

import { ContactForm } from "@/components/contacts/contact-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { contactTags, getCompanyName } from "@/lib/crm/contacts-queries";
import { getCustomFields } from "@/lib/crm/custom-fields";
import type { SearchParams } from "@/lib/crm/views";
import { isUuid, oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { createContact } from "../actions";

export const metadata: Metadata = { title: "New contact" };

/** `organizationId`, `name`, `email` and `phone` in the address fill in the form, for links from other pages. */
export default async function NewContactPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const param = (key: string) => oneParam(params[key])?.replaceAll("\0", "").trim().slice(0, 200) ?? "";
  const companyId = param("organizationId");
  const [firstName, ...rest] = param("name").split(/\s+/);

  const [companyName, owners, fields, tags] = await Promise.all([
    isUuid(companyId) ? getCompanyName(workspace.id, companyId) : null,
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "contact"),
    contactTags(workspace.id),
  ]);

  return (
    <>
      <Topbar crumbs={[{ label: "Contacts", href: "/contacts" }, { label: "New contact" }]} />
      <Page width="narrow">
        <ContactForm
          action={createContact}
          values={{
            firstName,
            lastName: rest.join(" "),
            email: param("email"),
            phone: param("phone"),
            company: companyName ? { id: companyId, label: companyName } : null,
            ownerId: user.id,
          }}
          owners={owners}
          fields={fields}
          tags={tags}
          cancelHref={companyName ? `/organizations/${companyId}` : "/contacts"}
        />
      </Page>
    </>
  );
}
