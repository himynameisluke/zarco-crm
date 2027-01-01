import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ContactForm } from "@/components/contacts/contact-form";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { contactTags, getContact } from "@/lib/crm/contacts-queries";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { contactName } from "@/lib/crm/names";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { updateContact } from "../../actions";

export const metadata: Metadata = { title: "Edit contact" };

export default async function EditContactPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const [contact, owners, fields, tags] = await Promise.all([
    getContact(workspace.id, id),
    getWorkspaceMembers(workspace.id),
    getCustomFields(workspace.id, "contact"),
    contactTags(workspace.id),
  ]);
  if (!contact) notFound();

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Contacts", href: "/contacts" },
          { label: contactName(contact), href: `/contacts/${id}` },
          { label: "Edit" },
        ]}
      />
      <Page width="narrow">
        <ContactForm
          action={updateContact.bind(null, id)}
          values={{
            ...contact,
            version: formVersion(contact.updatedAt),
            company: contact.organizationId ? { id: contact.organizationId, label: contact.company ?? "" } : null,
          }}
          owners={owners}
          fields={fields}
          tags={tags}
          cancelHref={`/contacts/${id}`}
        />
      </Page>
    </>
  );
}
